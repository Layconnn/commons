import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import { strFromU8, unzipSync } from "fflate";
import createJiti from "jiti";

// Data controls (H7 TDD, test plan; FRD FR-70 to FR-75) against a real
// database and in-memory storage: the 7 days' notice, what a retention run
// deletes, keeps and never touches, admin audit retention, the workspace
// export's files with nothing private in them, large audit exports, retries,
// expiry, and who may download.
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
const { persistSession, signAccessToken } = jiti("../middleware/auth.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { withLiveChanges } = jiti("../live/publish.ts");
const { runWithVia } = jiti("../enterprise/actor-context.ts");
const { bumpCapabilityVersion } = jiti("../enterprise/capabilities.ts");
const { pruneEnterprise } = jiti("../enterprise/sweep.ts");
const { retentionService, retentionSweep } = jiti("../data/retention.service.ts");
const { exportSweep } = jiti("../data/workspace-export.ts");
const { createMemoryStorage, setStorageForTests } = jiti("../services/files/storage.ts");
const { GET: download } = jiti("../../app/api/exports/[exportId]/route.ts");

// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
const enqueued = [];
notificationQueue.add = async (_name, payload, options) => { enqueued.push(payload); return { id: options?.jobId }; };

const sent = [];
setLiveDriverForTests({
  name: "local",
  publish: async (batches) => { sent.push(...batches); },
  revokeUser: async () => undefined,
  publishDoc: async () => undefined,
});
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => `${batch.channel} ${notice.k}`));
let storage;
beforeEach(() => {
  sent.length = 0;
  enqueued.length = 0;
  storage = createMemoryStorage();
  setStorageForTests(storage);
});

const DAY = 24 * 60 * 60 * 1000;
const ago = (days) => new Date(Date.now() - days * DAY);
const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `dat-${suffix()}`, headers: new Headers({ "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/140.0.0.0" }),
    requestMethod: "POST", ip: "203.0.113.9", responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `dt_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function setup() {
  const [owner, admin, ada] = await Promise.all(["Olu Owner", "Amy Admin", "Ada Lovelace"].map((name) => user(name)));
  const ws = await api(owner.id).workspace.create({ name: "Acme Platform", slug: `dt-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: admin.id, role: "ADMIN" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  const general = await prisma.conversation.findFirstOrThrow({ where: { workspaceId: ws.id, isGeneral: true } });
  return { ws, owner, admin, ada, general, in: { workspaceId: ws.id } };
}

async function conversation(t, kind, name = null) {
  const members = [t.owner, t.ada];
  const created = await prisma.conversation.create({ data: {
    workspaceId: t.ws.id, kind, name, createdByLabel: "Olu Owner", memberCount: members.length, ...(kind === "DIRECT" ? { dmKey: suffix() } : {}),
  } });
  await prisma.conversationMember.createMany({ data: members.map((member) => ({ conversationId: created.id, workspaceId: t.ws.id, userId: member.id })) });
  return created;
}
const message = (t, place, body, createdAt, extra = {}) => prisma.message.create({ data: { workspaceId: t.ws.id, conversationId: place.id, authorId: t.ada.id, authorLabel: "Ada Lovelace", body, createdAt, ...extra } });
const allowExport = async (t, lowestRole = "ADMIN") => {
  await prisma.capabilityPolicy.create({ data: { workspaceId: t.ws.id, capability: "EXPORT_WORKSPACE", lowestRole } });
  await bumpCapabilityVersion(t.ws.id);
};
const sweep = (step, now = new Date(), budget = 60_000) => withLiveChanges(() => runWithVia({ via: "SYSTEM" }, () => step(now, Date.now() + budget)));
const workspaceRow = (t) => prisma.workspace.findUniqueOrThrow({ where: { id: t.ws.id }, select: { messageRetentionDays: true, retentionStartsAt: true, retentionRunAt: true, auditRetentionDays: true } });
// The first run is due now: the notice has passed.
const inEffect = (t, days) => prisma.workspace.update({ where: { id: t.ws.id }, data: { messageRetentionDays: days, retentionStartsAt: ago(1), retentionRunAt: null } });
const exists = async (row) => (await prisma.message.count({ where: { id: row.id } })) === 1;
const expectCode = (promise, code) => assert.rejects(promise, (error) => { assert.equal(error.code, code, error.message); return true; });

after(async () => {
  setLiveDriverForTests(undefined);
  setStorageForTests(undefined);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("only the owner changes a period, and a shorter one waits 7 days when it would delete something (FR-70)", async () => {
  const t = await setup();
  const set = (days, who = t.owner) => api(who.id).dataControls.setMessageRetention({ ...t.in, days });
  for (const who of [t.admin, t.ada]) {
    await expectCode(set(90, who), "FORBIDDEN");
    await expectCode(api(who.id).dataControls.setAuditRetention({ ...t.in, days: 730 }), "FORBIDDEN");
  }
  await expectCode(api(t.owner.id).dataControls.setMessageRetention({ ...t.in, days: 45 }), "BAD_REQUEST");

  // Nothing is old enough: it applies at once.
  assert.deepEqual([(await set(365)).messageRetentionDays, (await set(365)).retentionStartsAt], [365, null]);
  assert.equal(await prisma.auditEvent.count({ where: { workspaceId: t.ws.id, action: "RETENTION_CHANGED" } }), 1, "choosing the same period changes nothing");

  await message(t, t.general, "An old plan", ago(100));
  sent.length = 0;
  const before = Date.now();
  const shorter = await set(90);
  const wait = shorter.retentionStartsAt.getTime() - before;
  assert.ok(wait >= 7 * DAY && wait < 7 * DAY + 60_000);
  assert.deepEqual(published().sort(), [`ws:${t.ws.id} audit.appended`, `ws:${t.ws.id} data.changed`]);
  const event = await prisma.auditEvent.findFirstOrThrow({ where: { workspaceId: t.ws.id, action: "RETENTION_CHANGED" }, orderBy: { createdAt: "desc" } });
  assert.deepEqual([event.actorUserId, event.area, event.details.label, event.details.previousDays, event.details.startsAt, event.ip], [t.owner.id, "DATA", "90 days", 365, shorter.retentionStartsAt.toISOString(), "203.0.113.9"]);

  // Managers read it (the banner); members don't.
  const seen = await api(t.admin.id).dataControls.get(t.in);
  assert.deepEqual([seen.messageRetentionDays, seen.canManage, seen.canExport, seen.exports], [90, false, false, []]);
  await expectCode(api(t.ada.id).dataControls.get(t.in), "FORBIDDEN");
  await expectCode(api((await user("Sam Stranger")).id).dataControls.get(t.in), "NOT_FOUND");

  // Nothing is deleted while the notice runs.
  await sweep(retentionSweep);
  assert.equal(await prisma.message.count({ where: { workspaceId: t.ws.id, body: "An old plan" } }), 1);

  // A longer period keeps the notice that already runs; shorter starts a new one; forever ends it.
  await prisma.workspace.update({ where: { id: t.ws.id }, data: { retentionStartsAt: new Date(Date.now() + 2 * DAY) } });
  assert.ok((await set(365)).retentionStartsAt.getTime() < Date.now() + 3 * DAY);
  assert.ok((await set(30)).retentionStartsAt.getTime() > Date.now() + 6 * DAY);
  assert.deepEqual([(await set(null)).messageRetentionDays, (await workspaceRow(t)).retentionStartsAt], [null, null]);
  // Once a period is in force, a longer one applies at once.
  await inEffect(t, 30);
  assert.equal((await set(365)).retentionStartsAt, null);
});

test("a run deletes old messages with what is on them, keeps decision sources, and touches nothing else (FR-71, FR-72)", async () => {
  const t = await setup();
  const secret = await conversation(t, "PRIVATE_CHANNEL", "leads");
  const direct = await conversation(t, "DIRECT");
  const old = await message(t, t.general, "Old chatter", ago(40));
  const deletedLongAgo = await message(t, t.general, "", ago(41), { deletedAt: ago(40) });
  await prisma.reaction.create({ data: { workspaceId: t.ws.id, messageId: old.id, userId: t.owner.id, emoji: "👍" } });
  await prisma.messageRevision.create({ data: { messageId: old.id, body: "Older chatter" } });
  await prisma.messageMention.create({ data: { messageId: old.id, conversationId: t.general.id, userId: t.owner.id } });
  const fileKey = `files/${t.ws.id}/${suffix()}`;
  await prisma.attachment.create({ data: { workspaceId: t.ws.id, key: fileKey, fileName: "plan.pdf", contentType: "application/pdf", size: 10, status: "ATTACHED", messageId: old.id } });
  const pollMessage = await message(t, t.general, "Lunch?", ago(39), { kind: "POLL" });
  const poll = (place, on) => prisma.poll.create({ data: { workspaceId: t.ws.id, conversationId: place.id, messageId: on.id, question: "Which one?", createdByLabel: "Ada Lovelace", options: { create: [{ position: 0, label: "A" }, { position: 1, label: "B" }] } }, include: { options: true } });
  const openPoll = await poll(t.general, pollMessage);
  await prisma.pollVote.create({ data: { pollId: openPoll.id, optionId: openPoll.options[0].id, userId: t.owner.id } });

  // Sources: a promoted reply keeps its thread up to the start, and a converted poll its message.
  const root = await message(t, secret, "Where do we host?", ago(60));
  const middle = await message(t, secret, "Two options", ago(59), { replyToId: root.id });
  const source = await message(t, secret, "Let's use Neon", ago(58), { replyToId: middle.id });
  const sideReply = await message(t, secret, "Nice", ago(57), { replyToId: source.id });
  const convertedMessage = await message(t, t.general, "Which cache?", ago(50), { kind: "POLL" });
  const converted = await poll(t.general, convertedMessage);
  const decision = (question, extra) => prisma.decision.create({ data: { workspaceId: t.ws.id, createdById: t.owner.id, createdByLabel: "Olu Owner", question, sourceDiscussionTitle: "A private channel", idempotencyKey: suffix(), ...extra } });
  const promoted = await decision("Host on Neon", { sourceMessageId: source.id, sourceConversationId: secret.id, sourceQuote: "Let's use Neon" });
  await decision("Cache in Redis", { sourcePollId: converted.id, sourceConversationId: t.general.id });

  const oldDirect = await message(t, direct, "Just between us", ago(45));
  const fresh = await message(t, t.general, "Today's news", ago(2), { replyToId: old.id });
  await prisma.conversation.update({ where: { id: direct.id }, data: { lastMessageAt: oldDirect.createdAt } });
  await prisma.conversation.update({ where: { id: secret.id }, data: { lastMessageAt: sideReply.createdAt } });
  await prisma.conversation.update({ where: { id: t.general.id }, data: { lastMessageAt: fresh.createdAt } });
  const scheduled = await prisma.scheduledMessage.create({ data: { workspaceId: t.ws.id, authorId: t.ada.id, conversationId: t.general.id, body: "Later", sendAt: new Date(Date.now() + DAY), timeZone: "UTC", createdAt: ago(60) } });

  // Old records of every other kind, which retention never deletes.
  const discussion = await prisma.discussion.create({ data: { workspaceId: t.ws.id, authorId: t.ada.id, title: "Hosting", body: "Options", createdAt: ago(300) } });
  await prisma.comment.create({ data: { workspaceId: t.ws.id, discussionId: discussion.id, authorId: t.ada.id, body: "Neon", createdAt: ago(300) } });
  await api(t.ada.id).page.create({ ...t.in, title: "Handbook" });
  await api(t.ada.id).task.create({ ...t.in, title: "Move the database" });
  const record = async () => Promise.all([
    prisma.decision.count({ where: t.in }), prisma.decisionRevision.count({ where: { decision: t.in } }), prisma.discussion.count({ where: t.in }), prisma.comment.count({ where: t.in }),
    prisma.page.count({ where: t.in }), prisma.task.count({ where: t.in }), prisma.activityEvent.count({ where: t.in }), prisma.scheduledMessage.count({ where: t.in }), prisma.conversation.count({ where: t.in }),
  ]);
  const before = await record();
  // Another workspace keeps everything.
  const other = await setup();
  const elsewhere = await message(other, other.general, "Old but kept", ago(400));

  await inEffect(t, 30);
  sent.length = 0;
  const result = await sweep(retentionSweep);
  assert.deepEqual([result.count, result.done], [5, true]);
  for (const gone of [old, deletedLongAgo, pollMessage, sideReply, oldDirect]) assert.equal(await exists(gone), false, gone.body);
  for (const kept of [root, middle, source, convertedMessage, fresh, elsewhere]) assert.equal(await exists(kept), true, kept.body);
  assert.deepEqual(await record(), before);
  assert.equal(await prisma.scheduledMessage.count({ where: { id: scheduled.id } }), 1);
  assert.equal((await prisma.decision.findUniqueOrThrow({ where: { id: promoted.id } })).sourceMessageId, source.id);
  assert.equal(await prisma.poll.count({ where: { id: openPoll.id } }), 0);
  assert.equal(await prisma.pollVote.count({ where: { pollId: openPoll.id } }), 0);
  assert.equal(await prisma.deletedFile.count({ where: { key: fileKey } }), 1);
  assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: fresh.id } })).replyToId, null);

  // Each conversation's latest time is that of what is left.
  const last = async (place) => (await prisma.conversation.findUniqueOrThrow({ where: { id: place.id } })).lastMessageAt?.getTime() ?? null;
  assert.deepEqual([await last(t.general), await last(secret), await last(direct)], [fresh.createdAt.getTime(), source.createdAt.getTime(), null]);

  // Recorded with counts; private conversations are announced to their people only.
  const run = await prisma.auditEvent.findFirstOrThrow({ where: { workspaceId: t.ws.id, action: "RETENTION_RUN" } });
  assert.deepEqual([run.actorType, run.via, run.details.days, run.details.deleted], ["SYSTEM", "SYSTEM", 30, { messages: 5, reactions: 1, revisions: 1, mentions: 1, polls: 1, files: 1 }]);
  const notices = sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
  assert.ok(notices.some((notice) => notice.channel === `ws:${t.ws.id}` && notice.k === "conversation.changed" && notice.t === t.general.id && !notice.by));
  assert.ok(notices.some((notice) => notice.k === "conversation.changed" && notice.t === secret.id));
  assert.ok(notices.filter((notice) => [secret.id, direct.id].includes(notice.t)).every((notice) => !notice.channel.startsWith("ws:")));
  assert.ok(published().includes(`ws:${t.ws.id} data.changed`));

  // Once a day.
  const late = await message(t, t.general, "Found later", ago(50));
  assert.equal((await sweep(retentionSweep)).count, 0);
  assert.equal(await exists(late), true);
  assert.equal((await sweep(retentionSweep, new Date(Date.now() + DAY))).count, 1);
});

test("a long run stops at the deadline and goes on next time, in batches (FR-71)", async () => {
  const t = await setup();
  await prisma.message.createMany({ data: Array.from({ length: 1_200 }, (_, index) => ({ workspaceId: t.ws.id, conversationId: t.general.id, authorId: t.ada.id, authorLabel: "Ada Lovelace", body: `Old ${index}`, createdAt: new Date(ago(100).getTime() + index) })) });
  await inEffect(t, 90);
  assert.deepEqual(await retentionSweep(new Date(), Date.now() - 1), { count: 0, done: false });
  assert.equal((await workspaceRow(t)).retentionRunAt, null);
  assert.equal((await sweep(retentionSweep)).count, 1_200);
  assert.ok((await workspaceRow(t)).retentionRunAt);
  assert.equal(await prisma.message.count({ where: { workspaceId: t.ws.id, body: { startsWith: "Old" } } }), 0);
});

test("admin events are kept for the chosen time; activity stays (FR-73, FR-30)", async () => {
  const t = await setup();
  const auditAt = (days) => prisma.auditEvent.create({ data: { workspaceId: t.ws.id, actorType: "SYSTEM", actorLabel: "Commons", area: "ACCESS", action: "POLICY_CHANGED", targetType: "WORKSPACE", createdAt: ago(days) } });
  const [recent, older, ancient] = [await auditAt(300), await auditAt(500), await auditAt(800)];
  await prisma.activityEvent.create({ data: { workspaceId: t.ws.id, actorLabel: "Ada", kind: "DISCUSSION_CREATED", subjectType: "DISCUSSION", subjectId: "d1", createdAt: ago(900) } });
  const left = async () => (await prisma.auditEvent.findMany({ where: { id: { in: [recent.id, older.id, ancient.id] } }, orderBy: { createdAt: "desc" } })).map((row) => row.id);

  assert.equal((await api(t.owner.id).dataControls.setAuditRetention({ ...t.in, days: 730 })).auditRetentionDays, 730);
  await pruneEnterprise(new Date());
  assert.deepEqual(await left(), [recent.id, older.id]);
  await api(t.owner.id).dataControls.setAuditRetention({ ...t.in, days: 365 });
  await pruneEnterprise(new Date());
  assert.deepEqual(await left(), [recent.id]);
  assert.equal(await prisma.activityEvent.count({ where: { workspaceId: t.ws.id, subjectId: "d1" } }), 1);
  const changed = await prisma.auditEvent.findFirstOrThrow({ where: { workspaceId: t.ws.id, action: "RETENTION_CHANGED" }, orderBy: { createdAt: "asc" } });
  assert.deepEqual([changed.details.kind, changed.details.label], ["audit", "2 years"]);
});

test("without file storage there is no export (FR-75)", async () => {
  const t = await setup();
  setStorageForTests(null);
  assert.equal((await api(t.owner.id).dataControls.get(t.in)).storageConfigured, false);
  await assert.rejects(api(t.owner.id).dataControls.startExport(t.in), { code: "BAD_REQUEST", message: "Workspace export needs file storage, which isn't set up on this server." });
  // Taken away after one was asked for: it fails and says why.
  setStorageForTests(storage);
  const { id } = await api(t.owner.id).dataControls.startExport(t.in);
  setStorageForTests(null);
  await sweep(exportSweep);
  const row = await prisma.workspaceExport.findUniqueOrThrow({ where: { id } });
  assert.deepEqual([row.status, row.error], ["FAILED", "Workspace export needs file storage, which isn't set up on this server."]);
});

const PRIVATE = "TOPSECRET";

// A workspace with one of everything, and "TOPSECRET" wherever it must not leave.
async function furnished() {
  const t = await setup();
  const team = await prisma.team.create({ data: { workspaceId: t.ws.id, name: "Architecture", handle: "architecture", createdByLabel: "Olu Owner" } });
  await prisma.teamMember.create({ data: { teamId: team.id, workspaceId: t.ws.id, userId: t.ada.id, isLead: true } });
  await prisma.capabilityGrant.create({ data: { workspaceId: t.ws.id, capability: "FINALIZE_DECISION", teamId: team.id } });
  const ada = api(t.ada.id);

  const discussion = await ada.discussion.create({ ...t.in, title: "Which database?", body: "Postgres or MySQL?" });
  await ada.comment.create({ ...t.in, discussionId: discussion.id, body: "Postgres has more extensions" });

  await message(t, t.general, "Hello, everyone", ago(3));
  await message(t, t.general, `${PRIVATE} deleted`, ago(2), { deletedAt: ago(1) });
  const secret = await conversation(t, "PRIVATE_CHANNEL", "topsecret-leads");
  const direct = await conversation(t, "DIRECT");
  await message(t, secret, `${PRIVATE} plan`, ago(3));
  await message(t, direct, `${PRIVATE} chat`, ago(3));

  const handbook = await ada.page.create({ ...t.in, title: "Handbook" });
  const child = await ada.page.create({ ...t.in, title: "Onboarding", parentId: handbook.id });
  const twin = await ada.page.create({ ...t.in, title: "Onboarding", parentId: handbook.id });
  const locked = await ada.page.create({ ...t.in, title: "Policies" });
  const hidden = await ada.page.create({ ...t.in, title: `${PRIVATE} diary` });
  const trashed = await ada.page.create({ ...t.in, title: "Old drafts" });
  // The owner exports, and their own private page stays out too.
  const mine = await api(t.owner.id).page.create({ ...t.in, title: `${PRIVATE} notes` });
  await prisma.page.update({ where: { id: locked.id }, data: { access: "LOCKED" } });
  await prisma.page.updateMany({ where: { id: { in: [hidden.id, mine.id] } }, data: { access: "PRIVATE" } });
  await prisma.page.update({ where: { id: trashed.id }, data: { archivedAt: new Date() } });
  const content = { type: "doc", content: [{ type: "paragraph", attrs: { blockId: "b1" }, content: [{ type: "text", text: "See " }, { type: "pageLink", attrs: { pageId: mine.id } }, { type: "text", text: " and " }, { type: "pageLink", attrs: { pageId: child.id } }] }] };
  const row = await prisma.page.findUniqueOrThrow({ where: { id: handbook.id }, select: { lastSeq: true } });
  await prisma.page.update({ where: { id: handbook.id }, data: { contentJson: content, derivedSeq: row.lastSeq } });

  const vendors = await ada.database.create({ ...t.in, title: "Vendors" });
  await ada.database.addRow({ databaseId: vendors.id, title: "Neon" });
  const salaries = await ada.database.create({ ...t.in, title: `${PRIVATE} salaries` });
  const salary = await ada.database.addRow({ databaseId: salaries.id, title: `${PRIVATE} row` });
  await prisma.page.update({ where: { id: salaries.id }, data: { access: "PRIVATE" } });
  // A private database's row has its own text, and its own access still says Workspace.
  await prisma.page.update({ where: { id: salary.id }, data: { wordCount: 2, plainText: `${PRIVATE} row` } });

  const decision = (data) => prisma.decision.create({ data: { workspaceId: t.ws.id, createdById: t.ada.id, createdByLabel: "Ada Lovelace", sourceDiscussionTitle: "Which database?", idempotencyKey: suffix(), ...data } });
  const finalized = await decision({ question: "Use Postgres", outcome: "Postgres 17", status: "DECIDED", decidedAt: new Date(), teamId: team.id, ownerId: t.ada.id, sourceWorkspaceId: t.ws.id, sourceDiscussionId: discussion.id, finalizedAuthority: `grant:team:${team.id}` });
  await prisma.decisionDissent.create({ data: { workspaceId: t.ws.id, decisionId: finalized.id, authorId: t.admin.id, authorLabel: "Amy Admin", body: "MySQL is enough" } });
  // Proposed while its page was open; the page is private now.
  const fromPage = await decision({ question: "Write it down", sourceDiscussionTitle: `${PRIVATE} diary`, sourcePageId: hidden.id, sourcePageBlockId: "b1" });
  await decision({ question: `${PRIVATE} deleted`, deletedAt: new Date() });

  await ada.task.create({ ...t.in, title: "=SUM(1)", description: "Move the data" });
  await prisma.project.create({ data: { workspaceId: t.ws.id, name: "Migration", leadId: t.ada.id, createdByLabel: "Ada Lovelace", decisions: { create: { decisionId: finalized.id, workspaceId: t.ws.id } } } });
  return { ...t, team, discussion, finalized, fromPage, twin };
}

const fetchExport = async (id, who) => download(
  new Request(`http://localhost:3000/api/exports/${id}`, { headers: who ? { authorization: await bearer(who) } : {} }),
  { params: Promise.resolve({ exportId: id }) },
);
async function bearer(who) {
  const sessionId = suffix();
  await persistSession(suffix(), who.id, sessionId, 600);
  return `Bearer ${signAccessToken(who.id, sessionId)}`;
}

test("a workspace export holds what everyone can read and nothing private (FR-74)", async () => {
  const t = await furnished();
  await expectCode(api(t.admin.id).dataControls.startExport(t.in), "FORBIDDEN");
  await expectCode(api(t.admin.id).dataControls.exports(t.in), "FORBIDDEN");
  sent.length = 0;
  const started = await api(t.owner.id).dataControls.startExport(t.in);
  assert.deepEqual([started.status, started.kind, started.requestedBy.label], ["QUEUED", "WORKSPACE", "Olu Owner"]);
  assert.deepEqual(published(), [`ws:${t.ws.id} data.changed`]);
  await expectCode(api(t.owner.id).dataControls.startExport(t.in), "CONFLICT");

  sent.length = 0;
  const swept = await sweep(exportSweep);
  assert.deepEqual([swept.count, swept.done], [1, true]);
  const [ready] = await api(t.owner.id).dataControls.exports(t.in);
  const key = `exports/${t.ws.id}/${started.id}.zip`;
  assert.deepEqual([ready.status, ready.sizeBytes], ["READY", storage.objects.get(key).body.byteLength]);
  assert.ok(Math.abs(ready.expiresAt.getTime() - Date.now() - 7 * DAY) < 60_000);
  assert.deepEqual(published().sort(), [`ws:${t.ws.id} audit.appended`, `ws:${t.ws.id} data.changed`]);
  const exported = await prisma.auditEvent.findFirstOrThrow({ where: { workspaceId: t.ws.id, action: "WORKSPACE_EXPORTED" } });
  assert.deepEqual([exported.actorUserId, exported.targetId], [t.owner.id, started.id]);
  const notice = enqueued.map((payload) => payload.event ?? payload).find((payload) => JSON.stringify(payload).includes("EXPORT_READY"));
  assert.ok(notice, "the requester is told");
  assert.ok(JSON.stringify(notice).includes(started.id));

  const files = Object.fromEntries(Object.entries(unzipSync(storage.objects.get(key).body)).map(([path, body]) => [path, strFromU8(body)]));
  const paths = Object.keys(files);
  for (const path of ["README.md", "workspace.json", "decisions/decisions.csv", "channels/general.jsonl", "pages/Handbook.md", "pages/Handbook/Onboarding.md", "pages/Handbook/Onboarding (2).md", "pages/Policies.md", "databases/Vendors.csv", "tasks.csv", "projects.json", "audit.csv"]) {
    assert.ok(paths.includes(path), `${path} is missing from ${paths.join(", ")}`);
  }
  assert.ok(!paths.some((path) => path.includes("Old drafts")), "nothing from the trash");
  assert.ok(paths.some((path) => path.startsWith("discussions/which-database-")));
  for (const [path, body] of Object.entries(files)) {
    assert.ok(!path.toUpperCase().includes(PRIVATE), path);
    assert.ok(!body.toUpperCase().includes(PRIVATE), `${path} holds something private`);
  }

  const workspace = JSON.parse(files["workspace.json"]);
  const ada = workspace.members.find((member) => member.id === t.ada.id);
  assert.deepEqual([ada.email, ada.role, ada.teams], [t.ada.email, "MEMBER", [{ handle: "architecture", lead: true }]]);
  assert.equal(workspace.permissions.lowestRoles.length, 13);
  assert.equal(workspace.permissions.grants[0].team, "architecture");

  const decision = JSON.parse(files[paths.find((path) => path.endsWith("-use-postgres.json"))]);
  assert.deepEqual([decision.outcome, decision.finalizedAs, decision.team, decision.owner, decision.source.title, decision.dissents[0].body], ["Postgres 17", "Architecture team grant", "architecture", "Ada Lovelace", "Which database?", "MySQL is enough"]);
  assert.equal(JSON.parse(files[paths.find((path) => path.endsWith("-write-it-down.json"))]).source.title, "A private page");
  const discussion = JSON.parse(files[paths.find((path) => path.startsWith("discussions/"))]);
  assert.deepEqual(discussion.replies.map((reply) => [reply.author, reply.body]), [["Ada Lovelace", "Postgres has more extensions"]]);
  const lines = files["channels/general.jsonl"].trim().split("\n").map((line) => JSON.parse(line));
  assert.ok(lines.some((line) => line.body === "Hello, everyone" && line.author === "Ada Lovelace"));
  assert.match(files["pages/Handbook.md"], /a page you can't open/);
  assert.match(files["pages/Handbook.md"], /\[Onboarding\]/);
  assert.match(files["databases/Vendors.csv"], /Neon/);
  assert.match(files["tasks.csv"], /'=SUM\(1\)/);
  assert.equal(JSON.parse(files["projects.json"])[0].decisions[0].question, "Use Postgres");
  assert.match(files["audit.csv"], /MEMBER_ADDED/);
  assert.match(files["README.md"], /## What was left out/);

  // The download, for people who may export now.
  const response = await fetchExport(started.id, t.owner);
  assert.equal(response.status, 302);
  assert.ok(response.headers.get("location").startsWith(`memory://download/${key}`));
  assert.match(response.headers.get("location"), /expires=900$/);
  assert.match((await api(t.owner.id).dataControls.download({ exportId: started.id })).url, /-export-\d{4}-\d{2}-\d{2}\.zip/);
  const anonymous = await fetchExport(started.id, null);
  assert.deepEqual([anonymous.status, new URL(anonymous.headers.get("location")).pathname], [303, "/login"]);
  for (const who of [t.admin, t.ada, await user("Sam Stranger")]) assert.equal((await fetchExport(started.id, who)).status, 404);
  await allowExport(t);
  assert.equal((await fetchExport(started.id, t.admin)).status, 302);
  await prisma.capabilityPolicy.updateMany({ where: { workspaceId: t.ws.id }, data: { lowestRole: "OWNER" } });
  await bumpCapabilityVersion(t.ws.id);
  assert.equal((await fetchExport(started.id, t.admin)).status, 404, "the permission counts as it is now");

  // 7 days later the file is gone.
  await prisma.workspaceExport.update({ where: { id: started.id }, data: { expiresAt: ago(0.01) } });
  assert.equal((await fetchExport(started.id, t.owner)).status, 404, "even before the sweep");
  await sweep(exportSweep);
  assert.equal(storage.objects.size, 0);
  const [expired] = await api(t.owner.id).dataControls.exports(t.in);
  assert.equal(expired.status, "EXPIRED");
});

test("a build is tried three times, a cut-off one is picked up, and three a day is the limit (FR-74)", async () => {
  const t = await setup();
  const start = () => api(t.owner.id).dataControls.startExport(t.in);
  const row = (id) => prisma.workspaceExport.findUniqueOrThrow({ where: { id } });
  const real = storage.putStream;
  storage.putStream = async () => { throw new Error("storage is down"); };
  const { id } = await start();
  for (const status of ["QUEUED", "QUEUED", "FAILED"]) {
    assert.equal((await sweep(exportSweep)).done, status === "FAILED");
    assert.equal((await row(id)).status, status);
  }
  assert.equal((await api(t.owner.id).dataControls.get(t.in)).exports[0].error, "The export could not be prepared. Start it again.");

  // Too little time left: it waits for the next call.
  storage.putStream = real;
  const next = await start();
  assert.deepEqual(await sweep(exportSweep, new Date(), 1_000), { count: 0, done: false });
  // Another sweep is building it; then that sweep dies.
  await prisma.workspaceExport.update({ where: { id: next.id }, data: { status: "BUILDING", expiresAt: new Date(Date.now() + 60_000) } });
  assert.equal((await sweep(exportSweep)).count, 0);
  assert.equal((await api(t.owner.id).dataControls.get(t.in)).exports[0].expiresAt, null, "a lease is not an end date");
  await prisma.workspaceExport.update({ where: { id: next.id }, data: { expiresAt: ago(0.01) } });
  assert.equal((await sweep(exportSweep)).count, 1);
  assert.equal((await row(next.id)).status, "READY");

  // The failed one does not count towards three a day.
  for (let count = 0; count < 2; count += 1) { await start(); await sweep(exportSweep); }
  await assert.rejects(start(), { code: "CONFLICT", message: "A workspace can be exported 3 times a day. Try again tomorrow." });

  // Deleting the workspace queues its files.
  const keys = [...storage.objects.keys()];
  assert.equal(keys.length, 3);
  await api(t.owner.id).workspace.remove({ workspaceId: t.ws.id, confirmName: "Acme Platform" });
  assert.equal(await prisma.deletedFile.count({ where: { key: { in: keys } } }), 3);
});

test("the sweep builds a large audit export with its filters, for audit log readers (FR-29)", async () => {
  const t = await setup();
  await api(t.owner.id).dataControls.setAuditRetention({ ...t.in, days: 730 });
  const until = new Date();
  await api(t.owner.id).dataControls.setAuditRetention({ ...t.in, days: 365 });
  const job = await prisma.workspaceExport.create({ data: { workspaceId: t.ws.id, kind: "AUDIT", requestedById: t.admin.id, requestedByLabel: "Amy Admin", filters: { filters: { actions: ["RETENTION_CHANGED"] }, format: "jsonl", until: until.toISOString() } } });
  await sweep(exportSweep);
  const key = `exports/${t.ws.id}/${job.id}.jsonl`;
  const lines = strFromU8(storage.objects.get(key).body).trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(lines.map((line) => [line.action, line.details.days]), [["RETENTION_CHANGED", 730]], "up to the moment it was asked for");
  assert.equal(await prisma.auditEvent.count({ where: { workspaceId: t.ws.id, action: "WORKSPACE_EXPORTED" } }), 0);
  assert.deepEqual((await api(t.owner.id).dataControls.exports(t.in)), [], "the Data page lists workspace exports only");
  assert.equal((await fetchExport(job.id, t.admin)).status, 302);
  assert.equal((await fetchExport(job.id, t.ada)).status, 404);
});

test("changing a period while it runs stops it", async () => {
  const t = await setup();
  const old = await message(t, t.general, "Old", ago(100));
  await inEffect(t, 90);
  await retentionService.setMessageRetention(t.owner.id, { workspaceId: t.ws.id, days: null }, { requestId: "r1" });
  await sweep(retentionSweep);
  assert.equal(await exists(old), true);
});
