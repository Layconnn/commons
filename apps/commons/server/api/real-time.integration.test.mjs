import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Real time, row 1 (H3 TDD, test plan; FRD FR-8, FR-64 to FR-67, NFR-1, NFR-2,
// NFR-7) against a real database: the migration's #general backfill, new
// members joining #general, requireConversation per kind and role, leaving a
// workspace (memberships, counts, scheduled messages, reminders, empty private
// channels), decisions from a message or a poll, the activity feed's new
// subjects, private notices never reaching a workspace channel, the stub
// routers, and the migration's CHECK constraints.
const databaseUrl = process.env.DECISION_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_decision_test")) {
  throw new Error("Set DECISION_TEST_DATABASE_URL to an isolated database ending in _decision_test.");
}
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = databaseUrl;
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
process.env.JWT_REFRESH_SECRET ??= "test-jwt-refresh-secret-123456789";

const jiti = createJiti(import.meta.url, { nativeModules: ["@prisma/client"] });
const { appRouter } = jiti("./root.ts");
const { prisma } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { withLiveChanges } = jiti("../live/publish.ts");
const { requireConversation, isParticipant, participantIds, isChannelSteward } = jiti("../services/conversation.access.ts");
const { emitConversation } = jiti("../realtime/audience.ts");
const { arm, verifyQStash, dedupeId, setQStashPublisherForTests } = jiti("../realtime/qstash.ts");
const { recordActivity } = jiti("../services/activity.service.ts");
// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
// Notifications (an invite's creator hears about a join) are dropped, not queued.
const { notificationQueue } = jiti("../queue/notification.queue.ts");
notificationQueue.add = async (_name, _payload, options) => ({ id: options.jobId });

const sent = [];
setLiveDriverForTests({ name: "local", publish: async (batches) => { sent.push(...batches); }, revokeUser: async () => undefined });
beforeEach(() => { sent.length = 0; });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `rt-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `rt_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

// A workspace made through the service, so it has #general like every new one.
async function team() {
  const [owner, admin, ada, sam, outsider] = await Promise.all(["Olu Owner", "Ade Admin", "Ada Lovelace", "Sam Okoro", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Real time", slug: `rt-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: admin.id, role: "ADMIN" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  const general = await prisma.conversation.findFirstOrThrow({ where: { workspaceId: ws.id, isGeneral: true } });
  return { ws, owner, admin, ada, sam, outsider, general };
}

// Conversations written directly: rows 2 to 4 build the services that create them.
async function conversation(t, kind, members, extra = {}) {
  const ids = [...new Set(members.map((member) => member.id))].sort();
  const created = await prisma.conversation.create({
    data: {
      workspaceId: t.ws.id, kind, createdById: members[0]?.id ?? null, createdByLabel: "Test", memberCount: ids.length,
      ...(kind === "PUBLIC_CHANNEL" || kind === "PRIVATE_CHANNEL" ? { name: `c-${suffix().slice(0, 12)}` } : { dmKey: ids.join(",") }),
      ...extra,
    },
  });
  if (ids.length) await prisma.conversationMember.createMany({ data: ids.map((userId) => ({ conversationId: created.id, workspaceId: t.ws.id, userId })) });
  return created;
}

const message = (conv, author, body) => prisma.message.create({ data: { workspaceId: conv.workspaceId, conversationId: conv.id, authorId: author.id, authorLabel: author.name, body } });

async function poll(conv, creator, question = "Ship on Friday?") {
  const card = await prisma.message.create({ data: { workspaceId: conv.workspaceId, conversationId: conv.id, authorId: creator.id, authorLabel: creator.name, kind: "POLL", body: question } });
  return prisma.poll.create({
    data: {
      workspaceId: conv.workspaceId, conversationId: conv.id, messageId: card.id, question, createdById: creator.id, createdByLabel: creator.name,
      options: { create: [{ position: 0, label: "Yes" }, { position: 1, label: "No" }] },
    },
  });
}

async function expectCode(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    return true;
  });
}

const proposal = (t, overrides) => ({ workspaceId: t.ws.id, question: "Do we ship on Friday?", idempotencyKey: randomUUID(), ...overrides });
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));

after(async () => {
  setLiveDriverForTests(undefined);
  setQStashPublisherForTests(undefined);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

// ---------------------------------------------------------------------------
// FR-8: #general
// ---------------------------------------------------------------------------

test("the migration's backfill gives a workspace #general with every member and nothing unread, and is safe to run again", async () => {
  const [owner, member] = await Promise.all([user("Backfill Owner"), user("Backfill Member")]);
  // A workspace from before the release: written directly, so it has no #general.
  const ws = await prisma.workspace.create({ data: { name: "Before", slug: `rt-before-${suffix().slice(0, 16)}`, ownerId: owner.id } });
  await prisma.workspaceMember.createMany({ data: [{ workspaceId: ws.id, userId: owner.id, role: "OWNER" }, { workspaceId: ws.id, userId: member.id, role: "MEMBER" }] });
  const sql = readFileSync(new URL("../../prisma/migrations/20261231_real_time/migration.sql", import.meta.url), "utf8");
  const backfill = sql.slice(sql.indexOf("-- Backfill (FR-8)"));
  const statements = backfill.split(/;\s*\n/).map((part) => part.split("\n").filter((line) => !line.trim().startsWith("--")).join("\n").trim()).filter(Boolean);
  assert.equal(statements.length, 3);
  const rollback = new Error("rollback");
  await assert.rejects(prisma.$transaction(async (tx) => {
    // Twice: the second run changes nothing.
    for (let run = 0; run < 2; run += 1) for (const statement of statements) await tx.$executeRawUnsafe(statement);
    const generals = await tx.conversation.findMany({ where: { workspaceId: ws.id, isGeneral: true }, include: { members: true } });
    assert.equal(generals.length, 1);
    const [general] = generals;
    assert.equal(general.kind, "PUBLIC_CHANNEL");
    assert.equal(general.name, "general");
    assert.equal(general.createdByLabel, "Commons");
    assert.equal(general.memberCount, 2);
    assert.deepEqual(general.members.map((row) => row.userId).sort(), [owner.id, member.id].sort());
    throw rollback;
  }, { timeout: 30_000 }), (error) => error === rollback);
});

test("a new workspace starts with #general, and members added later or joining by link join it read up to now (FR-8)", async () => {
  const t = await team();
  assert.equal(t.general.name, "general");
  assert.equal(t.general.kind, "PUBLIC_CHANNEL");
  const members = await participantIds(prisma, t.general.id);
  assert.deepEqual(members, [t.owner.id, t.admin.id, t.ada.id, t.sam.id].sort());
  assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: t.general.id } })).memberCount, 4);
  const row = await prisma.conversationMember.findUniqueOrThrow({ where: { conversationId_userId: { conversationId: t.general.id, userId: t.sam.id } } });
  assert.ok(Date.now() - row.lastReadAt.getTime() < 60_000, "a new member starts with nothing unread");

  const joiner = await user("Link Joiner");
  const { token } = await api(t.owner.id).invite.create({ workspaceId: t.ws.id });
  await api(joiner.id).invite.join({ token });
  assert.ok(await isParticipant(prisma, t.general.id, joiner.id));
  assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: t.general.id } })).memberCount, 5);
  // Joining again changes nothing.
  await api(joiner.id).invite.join({ token });
  assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: t.general.id } })).memberCount, 5);

  // One #general per workspace, and only a public channel can be it.
  await assert.rejects(prisma.conversation.create({ data: { workspaceId: t.ws.id, kind: "PUBLIC_CHANNEL", name: "general-two", isGeneral: true, createdByLabel: "Test" } }));
  await assert.rejects(prisma.conversation.create({ data: { workspaceId: t.ws.id, kind: "PRIVATE_CHANNEL", name: `p-${suffix().slice(0, 8)}`, isGeneral: true, createdByLabel: "Test" } }));
});

// ---------------------------------------------------------------------------
// NFR-7, NFR-2: requireConversation per kind and role
// ---------------------------------------------------------------------------

test("requireConversation: public channels are readable by members, private ones only by participants, never by managers who aren't", async () => {
  const t = await team();
  const open = await conversation(t, "PUBLIC_CHANNEL", [t.ada, t.sam]);
  const closed = await conversation(t, "PRIVATE_CHANNEL", [t.ada]);
  const direct = await conversation(t, "DIRECT", [t.ada, t.sam]);
  const group = await conversation(t, "GROUP", [t.ada, t.sam, t.admin]);

  // Public: any member reads, only participants post, outsiders see nothing.
  assert.equal((await requireConversation(prisma, t.owner.id, open.id, "read")).participant, false);
  await expectCode(requireConversation(prisma, t.owner.id, open.id, "post"), "FORBIDDEN");
  assert.equal((await requireConversation(prisma, t.ada.id, open.id, "post")).participant, true);
  await expectCode(requireConversation(prisma, t.outsider.id, open.id, "read"), "NOT_FOUND");

  // Private, direct and group: NOT_FOUND for everyone else, the owner included.
  for (const conv of [closed, direct]) {
    await expectCode(requireConversation(prisma, t.owner.id, conv.id, "read"), "NOT_FOUND");
    await expectCode(requireConversation(prisma, t.admin.id, conv.id, "read"), "NOT_FOUND");
  }
  assert.equal((await requireConversation(prisma, t.admin.id, group.id, "post")).kind, "GROUP");
  await expectCode(requireConversation(prisma, t.owner.id, group.id, "read"), "NOT_FOUND");
  assert.equal((await requireConversation(prisma, t.ada.id, closed.id, "post")).role, "MEMBER");

  // The workspace given must match; an unknown id is NOT_FOUND too.
  const other = await team();
  await expectCode(requireConversation(prisma, t.ada.id, open.id, "read", { workspaceId: other.ws.id }), "NOT_FOUND");
  await expectCode(requireConversation(prisma, t.ada.id, "cmissing0000000000000000", "read"), "NOT_FOUND");

  // Archived: still readable, no longer open for posting.
  await prisma.conversation.update({ where: { id: open.id }, data: { archivedAt: new Date() } });
  await requireConversation(prisma, t.ada.id, open.id, "read");
  await expectCode(requireConversation(prisma, t.ada.id, open.id, "post"), "FORBIDDEN");

  // Stewards: the creator or a manager.
  const access = await requireConversation(prisma, t.sam.id, direct.id, "read");
  assert.equal(isChannelSteward(access, t.sam.id), false);
  assert.equal(isChannelSteward({ createdById: t.ada.id, role: "MEMBER" }, t.ada.id), true);
  assert.equal(isChannelSteward({ createdById: t.ada.id, role: "ADMIN" }, t.sam.id), true);
});

// ---------------------------------------------------------------------------
// FR-67: losing access
// ---------------------------------------------------------------------------

test("leaving or being removed takes every conversation membership, fails scheduled messages, deletes reminders and archives empty private channels (FR-67)", async () => {
  const t = await team();
  const shared = await conversation(t, "PRIVATE_CHANNEL", [t.ada, t.sam]);
  const alone = await conversation(t, "PRIVATE_CHANNEL", [t.sam]);
  const direct = await conversation(t, "DIRECT", [t.ada, t.sam]);
  const scheduled = await prisma.scheduledMessage.create({ data: { workspaceId: t.ws.id, authorId: t.sam.id, conversationId: shared.id, body: "Later", sendAt: new Date(Date.now() + 3_600_000), timeZone: "UTC" } });
  const delivered = await prisma.scheduledMessage.create({ data: { workspaceId: t.ws.id, authorId: t.sam.id, conversationId: shared.id, body: "Done", sendAt: new Date(), timeZone: "UTC", status: "SENT" } });
  await prisma.reminder.create({ data: { workspaceId: t.ws.id, userId: t.sam.id, note: "Follow up", remindAt: new Date(Date.now() + 3_600_000) } });
  // In another workspace, Sam's things stay.
  const other = await team();
  const kept = await prisma.reminder.create({ data: { workspaceId: other.ws.id, userId: other.sam.id, note: "Elsewhere", remindAt: new Date(Date.now() + 3_600_000) } });

  await api(t.sam.id).workspace.leave({ workspaceId: t.ws.id });

  assert.equal(await prisma.conversationMember.count({ where: { workspaceId: t.ws.id, userId: t.sam.id } }), 0);
  const [after1, after2, after3, general] = await Promise.all([shared, alone, direct, t.general].map((conv) => prisma.conversation.findUniqueOrThrow({ where: { id: conv.id } })));
  assert.equal(after1.memberCount, 1);
  assert.equal(after1.archivedAt, null);
  assert.equal(after2.memberCount, 0);
  assert.ok(after2.archivedAt, "a private channel left empty is archived (FR-5)");
  assert.equal(after3.memberCount, 1);
  assert.equal(after3.archivedAt, null, "direct messages are never archived");
  assert.equal(general.memberCount, 3);
  const failed = await prisma.scheduledMessage.findUniqueOrThrow({ where: { id: scheduled.id } });
  assert.equal(failed.status, "FAILED");
  assert.equal(failed.failureReason, "REMOVED");
  assert.equal((await prisma.scheduledMessage.findUniqueOrThrow({ where: { id: delivered.id } })).status, "SENT");
  assert.equal(await prisma.reminder.count({ where: { workspaceId: t.ws.id, userId: t.sam.id } }), 0);
  assert.ok(await prisma.reminder.findUnique({ where: { id: kept.id } }));
  // Their sidebars and lists update live: personal notices for their own data.
  assert.ok(published().some((notice) => notice.k === "schedule.changed" && notice.channel === `user:${t.sam.id}`));
  await expectCode(requireConversation(prisma, t.sam.id, shared.id, "read"), "NOT_FOUND");

  // Removed by a manager: the same.
  await api(t.owner.id).workspace.removeMember({ workspaceId: t.ws.id, userId: t.ada.id });
  assert.equal(await prisma.conversationMember.count({ where: { workspaceId: t.ws.id, userId: t.ada.id } }), 0);
  const emptied = await prisma.conversation.findUniqueOrThrow({ where: { id: shared.id } });
  assert.equal(emptied.memberCount, 0);
  assert.ok(emptied.archivedAt);
});

// ---------------------------------------------------------------------------
// FR-26, FR-39: decisions from a message or a poll
// ---------------------------------------------------------------------------

test("a decision promoted from a public channel message keeps the quote and links back, without naming private things", async () => {
  const t = await team();
  const open = await conversation(t, "PUBLIC_CHANNEL", [t.ada]);
  const said = await message(open, t.ada, "Let's ship on Friday.\nQA signed off.");
  const created = await api(t.sam.id).decision.create(proposal(t, { sourceMessageId: said.id }));
  assert.equal(created.sourceMessageId, said.id);
  assert.equal(created.sourceConversationId, open.id);
  assert.equal(created.sourceDiscussionId, null);
  assert.equal(created.sourceDiscussionTitle, `#${open.name}`);
  assert.equal(created.sourceQuote, "Let's ship on Friday.\nQA signed off.");
  const event = await prisma.activityEvent.findFirstOrThrow({ where: { subjectId: created.id } });
  assert.equal(event.kind, "DECISION_PROMOTED_FROM_MESSAGE");
  assert.deepEqual(Object.keys(event.summary).sort(), ["question", "status", "type"]);
  // A selection is kept as given, and the quote survives the message's deletion.
  const selected = await api(t.ada.id).decision.create(proposal(t, { sourceMessageId: said.id, sourceQuote: "QA signed off." }));
  assert.equal(selected.sourceQuote, "QA signed off.");
  await prisma.message.delete({ where: { id: said.id } });
  const record = await api(t.sam.id).decision.getById({ workspaceId: t.ws.id, decisionId: selected.id });
  assert.equal(record.sourceMessageId, null);
  assert.equal(record.conversationSource.visible, true);
  assert.equal(record.conversationSource.conversationId, open.id);
  assert.equal(record.conversationSource.quote, "QA signed off.");
  assert.equal(record.source, null, "a message source is not shown as a comment source");
  // A deleted message cannot be promoted.
  await expectCode(api(t.sam.id).decision.create(proposal(t, { sourceMessageId: said.id })), "NOT_FOUND");
});

test("promoting from private conversations: only participants can, the title is generic, and the record links only for participants", async () => {
  const t = await team();
  const closed = await conversation(t, "PRIVATE_CHANNEL", [t.ada, t.sam]);
  const direct = await conversation(t, "DIRECT", [t.ada, t.sam]);
  const secret = await message(closed, t.ada, "Hiring plan: two engineers");
  const dm = await message(direct, t.sam, "Can we decide on the vendor?");
  // Not a participant (a manager included): it does not exist.
  await expectCode(api(t.owner.id).decision.create(proposal(t, { sourceMessageId: secret.id })), "NOT_FOUND");
  await expectCode(api(t.outsider.id).decision.create(proposal(t, { sourceMessageId: secret.id })), "NOT_FOUND");

  sent.length = 0;
  const fromChannel = await api(t.ada.id).decision.create(proposal(t, { sourceMessageId: secret.id }));
  assert.equal(fromChannel.sourceDiscussionTitle, "A private channel");
  const fromDirect = await api(t.ada.id).decision.create(proposal(t, { sourceMessageId: dm.id }));
  assert.equal(fromDirect.sourceDiscussionTitle, "A direct message");

  // The workspace hears about the decision; the message's badge goes only to participants.
  const notices = published();
  assert.ok(notices.some((notice) => notice.k === "decision.proposed" && notice.channel === `ws:${t.ws.id}` && !notice.t));
  const updates = notices.filter((notice) => notice.k === "message.updated");
  assert.ok(updates.length >= 2);
  assert.ok(updates.every((notice) => notice.channel.startsWith("user:") && notice.s === "p"));
  assert.deepEqual([...new Set(updates.map((notice) => notice.channel))].sort(), [`user:${t.ada.id}`, `user:${t.sam.id}`].sort());
  for (const event of await prisma.activityEvent.findMany({ where: { workspaceId: t.ws.id, subjectId: { in: [fromChannel.id, fromDirect.id] } } })) {
    assert.ok(!JSON.stringify(event.summary).includes("Hiring"), "no private text in the summary");
    assert.ok(!JSON.stringify(event.summary).includes(closed.name), "no private channel name in the summary");
  }

  const seen = await api(t.sam.id).decision.getById({ workspaceId: t.ws.id, decisionId: fromChannel.id });
  assert.deepEqual({ visible: seen.conversationSource.visible, conversationId: seen.conversationSource.conversationId, messageId: seen.conversationSource.messageId }, { visible: true, conversationId: closed.id, messageId: secret.id });
  const hidden = await api(t.owner.id).decision.getById({ workspaceId: t.ws.id, decisionId: fromChannel.id });
  assert.deepEqual({ visible: hidden.conversationSource.visible, conversationId: hidden.conversationSource.conversationId, messageId: hidden.conversationSource.messageId, title: hidden.conversationSource.title }, { visible: false, conversationId: null, messageId: null, title: "A private conversation" });
});

test("converting a poll: the creator or a manager, once; the poll closes and its event follows the conversation's privacy", async () => {
  const t = await team();
  const open = await conversation(t, "PUBLIC_CHANNEL", [t.ada, t.sam]);
  const vote = await poll(open, t.ada);
  await expectCode(api(t.sam.id).decision.create(proposal(t, { sourcePollId: vote.id })), "FORBIDDEN");
  const created = await api(t.ada.id).decision.create(proposal(t, { sourcePollId: vote.id, outcome: "Yes" }));
  assert.equal(created.sourcePollId, vote.id);
  assert.equal(created.sourceConversationId, open.id);
  assert.equal(created.sourceDiscussionTitle, `#${open.name}`);
  const closed = await prisma.poll.findUniqueOrThrow({ where: { id: vote.id } });
  assert.ok(closed.closedAt);
  assert.equal(closed.closedById, t.ada.id);
  assert.deepEqual((await prisma.activityEvent.findMany({ where: { subjectId: vote.id } })).map((event) => event.kind), ["POLL_CONVERTED"]);
  assert.equal((await api(t.ada.id).decision.getById({ workspaceId: t.ws.id, decisionId: created.id })).pollSource.pollId, vote.id);
  // Once.
  await expectCode(api(t.owner.id).decision.create(proposal(t, { sourcePollId: vote.id })), "CONFLICT");

  // A manager may convert another's poll; in a private conversation no event is written.
  const closedChannel = await conversation(t, "PRIVATE_CHANNEL", [t.ada, t.admin]);
  const quiet = await poll(closedChannel, t.ada, "Hire a contractor?");
  sent.length = 0;
  await api(t.admin.id).decision.create(proposal(t, { sourcePollId: quiet.id }));
  assert.equal(await prisma.activityEvent.count({ where: { subjectId: quiet.id } }), 0);
  const notices = published().filter((notice) => notice.k === "poll.changed");
  assert.ok(notices.length >= 1);
  assert.ok(notices.every((notice) => notice.channel.startsWith("user:")));
  // Someone who cannot see the poll cannot convert it, whatever their role.
  const hiddenPoll = await poll(await conversation(t, "PRIVATE_CHANNEL", [t.sam]), t.sam);
  await expectCode(api(t.owner.id).decision.create(proposal(t, { sourcePollId: hiddenPoll.id })), "NOT_FOUND");
});

test("a decision names exactly one source", async () => {
  const t = await team();
  const discussion = await prisma.discussion.create({ data: { workspaceId: t.ws.id, authorId: t.ada.id, title: "Release", body: "When?" } });
  const open = await conversation(t, "PUBLIC_CHANNEL", [t.ada]);
  const said = await message(open, t.ada, "Friday");
  await expectCode(api(t.ada.id).decision.create(proposal(t, {})), "BAD_REQUEST");
  await expectCode(api(t.ada.id).decision.create(proposal(t, { sourceDiscussionId: discussion.id, sourceMessageId: said.id })), "BAD_REQUEST");
  await expectCode(api(t.ada.id).decision.create(proposal(t, { sourceMessageId: said.id, sourceCommentId: "cmissing0000000000000000" })), "BAD_REQUEST");
  // A discussion source works as before.
  const plain = await api(t.ada.id).decision.create(proposal(t, { sourceDiscussionId: discussion.id }));
  assert.equal(plain.sourceDiscussionTitle, "Release");
  assert.equal(plain.sourceConversationId, null);
});

// ---------------------------------------------------------------------------
// FR-64: activity for public channels and polls
// ---------------------------------------------------------------------------

test("channel and poll events show in the feed under Channels, available while their subject exists", async () => {
  const t = await team();
  const open = await conversation(t, "PUBLIC_CHANNEL", [t.ada]);
  const vote = await poll(open, t.ada);
  await prisma.$transaction((tx) => recordActivity(tx, { workspaceId: t.ws.id, actorUserId: t.ada.id, kind: "CHANNEL_CREATED", subjectType: "CHANNEL", subjectId: open.id, summary: { name: open.name } }));
  await new Promise((resolve) => setTimeout(resolve, 5));
  await prisma.$transaction((tx) => recordActivity(tx, { workspaceId: t.ws.id, actorUserId: t.ada.id, kind: "POLL_CREATED", subjectType: "POLL", subjectId: vote.id, summary: { conversationId: open.id, channel: open.name } }));
  const feed = await api(t.sam.id).activity.listByWorkspace({ workspaceId: t.ws.id, filter: "channels" });
  assert.deepEqual(feed.items.map((item) => [item.kind, item.available]), [["POLL_CREATED", true], ["CHANNEL_CREATED", true]]);
  await prisma.conversation.delete({ where: { id: open.id } });
  const later = await api(t.sam.id).activity.listByWorkspace({ workspaceId: t.ws.id, filter: "channels" });
  assert.deepEqual(later.items.map((item) => item.available), [false, false]);
});

// ---------------------------------------------------------------------------
// FR-66, NFR-2: private notices never reach ws:
// ---------------------------------------------------------------------------

test("emitConversation: a public channel notifies the workspace once; private ones only their participants' own channels", async () => {
  const t = await team();
  const open = await conversation(t, "PUBLIC_CHANNEL", [t.ada]);
  const closed = await conversation(t, "PRIVATE_CHANNEL", [t.ada, t.sam]);
  const group = await conversation(t, "GROUP", [t.ada, t.sam, t.admin]);
  sent.length = 0;
  await withLiveChanges(async () => {
    await emitConversation(open, { k: "message.created", c: "cmsg1", by: t.ada.id });
    await emitConversation(closed, { k: "message.created", c: "cmsg2", by: t.ada.id });
    await emitConversation(group, { k: "typing", by: t.ada.id });
    // Known participants skip the read; a transaction client finds new ones.
    await emitConversation({ ...closed, participantIds: [t.sam.id] }, { k: "conversation.read" });
  });
  const notices = published().filter((notice) => [open.id, closed.id, group.id].includes(notice.t));
  assert.deepEqual(notices.filter((notice) => notice.t === open.id).map((notice) => notice.channel), [`ws:${t.ws.id}`]);
  const privateNotices = notices.filter((notice) => notice.t !== open.id);
  assert.ok(privateNotices.length >= 6);
  assert.ok(privateNotices.every((notice) => notice.channel.startsWith("user:") && notice.s === "p"));
  assert.deepEqual(notices.filter((notice) => notice.k === "typing").map((notice) => notice.channel).sort(), [t.ada.id, t.sam.id, t.admin.id].map((id) => `user:${id}`).sort());
  assert.deepEqual(notices.filter((notice) => notice.k === "conversation.read").map((notice) => notice.channel), [`user:${t.sam.id}`]);
});

// ---------------------------------------------------------------------------
// Row 1 helpers and stubs
// ---------------------------------------------------------------------------

test("QStash arming is a quiet no-op without configuration, and unsigned calls are refused", async () => {
  setQStashPublisherForTests(null);
  assert.equal(await arm("reminder", "crem0000000000000000000001", new Date(Date.now() + 60_000)), false);
  const calls = [];
  setQStashPublisherForTests({ publishJSON: async (request) => { calls.push(request); return { messageId: "m" }; } });
  // Without NEXT_PUBLIC_APP_URL there is no URL to call: still a no-op.
  if (!process.env.NEXT_PUBLIC_APP_URL) assert.equal(await arm("poll", "cpoll000000000000000000001", new Date(Date.now() + 60_000)), false);
  setQStashPublisherForTests({ publishJSON: async () => { throw new Error("daily limit"); } });
  assert.equal(await arm("message", "cmsg00000000000000000000001", new Date(Date.now() + 60_000)), false, "a refusal never throws");
  setQStashPublisherForTests(undefined);
  assert.equal(dedupeId("reminder", "r1", new Date(1_800_000_000_000)), "reminder:r1:1800000000");
  const refused = await verifyQStash(new Request("http://localhost/api/realtime/due", { method: "POST", body: JSON.stringify({ kind: "reminder", id: "r1" }) }));
  assert.equal(refused.valid, false);
});

test("every new router is registered with its final inputs and answers SERVICE_UNAVAILABLE until its row fills it", async () => {
  const t = await team();
  const caller = api(t.ada.id);
  await expectCode(caller.conversation.list({ workspaceId: t.ws.id }), "SERVICE_UNAVAILABLE");
  await expectCode(caller.channel.browse({ workspaceId: t.ws.id }), "SERVICE_UNAVAILABLE");
  await expectCode(caller.message.send({ workspaceId: t.ws.id, conversationId: t.general.id, body: "Hello", clientNonce: randomUUID() }), "SERVICE_UNAVAILABLE");
  await expectCode(caller.presence.clearStatus(), "SERVICE_UNAVAILABLE");
  await expectCode(caller.schedule.count(), "SERVICE_UNAVAILABLE");
  await expectCode(caller.push.config(), "SERVICE_UNAVAILABLE");
  // Inputs are checked first.
  await expectCode(caller.message.send({ workspaceId: t.ws.id, conversationId: t.general.id, body: "   ", clientNonce: randomUUID() }), "BAD_REQUEST");
  await expectCode(caller.channel.create({ workspaceId: t.ws.id, name: "no!", visibility: "PUBLIC" }), "BAD_REQUEST");
  await expectCode(caller.poll.create({ workspaceId: t.ws.id, conversationId: t.general.id, question: "Q?", options: ["Same", "same"], clientNonce: randomUUID() }), "BAD_REQUEST");
});

test("the migration's CHECKs keep conversations, messages, reactions, polls, scheduled messages, reminders and quiet hours well formed", async () => {
  const t = await team();
  const base = { workspaceId: t.ws.id, createdByLabel: "Test" };
  await assert.rejects(prisma.conversation.create({ data: { ...base, kind: "PUBLIC_CHANNEL", name: "Has Spaces" } }));
  await assert.rejects(prisma.conversation.create({ data: { ...base, kind: "PUBLIC_CHANNEL" } }));
  await assert.rejects(prisma.conversation.create({ data: { ...base, kind: "DIRECT", name: "named", dmKey: "a,b" } }));
  await assert.rejects(prisma.conversation.create({ data: { ...base, kind: "GROUP" } }));
  await assert.rejects(prisma.conversation.create({ data: { ...base, kind: "PUBLIC_CHANNEL", name: `t-${suffix().slice(0, 8)}`, topic: "x".repeat(251) } }));
  const open = await conversation(t, "PUBLIC_CHANNEL", [t.ada]);
  await assert.rejects(prisma.message.create({ data: { workspaceId: t.ws.id, conversationId: open.id, authorLabel: "Ada", body: "x".repeat(4001) } }));
  const said = await message(open, t.ada, "Hello");
  // Messages are ordered by clock_timestamp(), so two in one transaction keep their order.
  const [first, second] = await prisma.$transaction([
    prisma.message.create({ data: { workspaceId: t.ws.id, conversationId: open.id, authorLabel: "System", kind: "SYSTEM", body: "", metadata: { action: "joined" } } }),
    prisma.message.create({ data: { workspaceId: t.ws.id, conversationId: open.id, authorId: t.ada.id, authorLabel: "Ada", body: "Hi" } }),
  ]);
  assert.ok(second.createdAt.getTime() >= first.createdAt.getTime());
  // A send retried with the same nonce is stored once.
  await prisma.message.create({ data: { workspaceId: t.ws.id, conversationId: open.id, authorId: t.ada.id, authorLabel: "Ada", body: "Once", clientNonce: "nonce-123456" } });
  await assert.rejects(prisma.message.create({ data: { workspaceId: t.ws.id, conversationId: open.id, authorId: t.ada.id, authorLabel: "Ada", body: "Once", clientNonce: "nonce-123456" } }));
  // Reactions gain a message target; still exactly one target and the same emoji.
  await prisma.reaction.create({ data: { workspaceId: t.ws.id, messageId: said.id, userId: t.sam.id, emoji: "👍" } });
  await assert.rejects(prisma.reaction.create({ data: { workspaceId: t.ws.id, messageId: said.id, userId: t.sam.id, emoji: "👍" } }));
  const discussion = await prisma.discussion.create({ data: { workspaceId: t.ws.id, authorId: t.ada.id, title: "Two targets", body: "No" } });
  await assert.rejects(prisma.reaction.create({ data: { workspaceId: t.ws.id, messageId: said.id, discussionId: discussion.id, userId: t.ada.id, emoji: "🎉" } }));
  await assert.rejects(prisma.reaction.create({ data: { workspaceId: t.ws.id, messageId: said.id, userId: t.ada.id, emoji: "🦄" } }));
  // Existing reactions on discussions still work.
  await prisma.reaction.create({ data: { workspaceId: t.ws.id, discussionId: discussion.id, userId: t.ada.id, emoji: "🎉" } });
  // Attachments gain a message target.
  await prisma.attachment.create({ data: { workspaceId: t.ws.id, key: `files/${t.ws.id}/${suffix()}`, fileName: "a.txt", contentType: "text/plain", size: 1, status: "ATTACHED", messageId: said.id } });
  await assert.rejects(prisma.attachment.create({ data: { workspaceId: t.ws.id, key: `files/${t.ws.id}/${suffix()}`, fileName: "b.txt", contentType: "text/plain", size: 1, status: "ATTACHED", messageId: said.id, discussionId: discussion.id } }));
  // A poll is a message or a reply, never neither.
  await assert.rejects(prisma.poll.create({ data: { workspaceId: t.ws.id, conversationId: open.id, question: "Q?", createdByLabel: "Ada" } }));
  // A scheduled message goes to one place.
  await assert.rejects(prisma.scheduledMessage.create({ data: { workspaceId: t.ws.id, authorId: t.ada.id, body: "Nowhere", sendAt: new Date(), timeZone: "UTC" } }));
  await assert.rejects(prisma.scheduledMessage.create({ data: { workspaceId: t.ws.id, authorId: t.ada.id, conversationId: open.id, discussionId: discussion.id, body: "Both", sendAt: new Date(), timeZone: "UTC" } }));
  // A reminder is about one item; without one it needs a note.
  await assert.rejects(prisma.reminder.create({ data: { workspaceId: t.ws.id, userId: t.ada.id, remindAt: new Date() } }));
  await assert.rejects(prisma.reminder.create({ data: { workspaceId: t.ws.id, userId: t.ada.id, remindAt: new Date(), messageId: said.id, discussionId: discussion.id } }));
  const aboutMessage = await prisma.reminder.create({ data: { workspaceId: t.ws.id, userId: t.ada.id, remindAt: new Date(), messageId: said.id } });
  // A reminder about a deleted item still fires: no foreign key holds it.
  await prisma.message.delete({ where: { id: said.id } });
  assert.equal((await prisma.reminder.findUniqueOrThrow({ where: { id: aboutMessage.id } })).messageId, said.id);
  // Quiet hours: both or neither, minutes of a day.
  const quiet = (data) => prisma.userPreference.upsert({ where: { userId: t.ada.id }, create: { userId: t.ada.id, ...data }, update: data });
  await assert.rejects(quiet({ quietStart: 600, quietEnd: null }));
  await assert.rejects(quiet({ quietStart: 600, quietEnd: 1440 }));
  await quiet({ quietStart: 1320, quietEnd: 420 });
});
