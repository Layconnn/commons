import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Slash commands, row 8 (H3 TDD, test plan; FRD FR-49) against a real
// database: /decide posts one decision card and one proposal linked to it,
// once per client nonce; from a discussion composer it creates the proposal
// and posts nothing; private conversations stay private (the card's notices
// go to participants only, and the activity event and the record name no
// private conversation); permissions; a failed proposal removes its card.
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
const { decisionService } = jiti("../services/decision.service.ts");
setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
notificationQueue.add = async (_name, _payload, options) => ({ id: options?.jobId });

const sent = [];
setLiveDriverForTests({ name: "local", publish: async (batches) => { sent.push(...batches); }, revokeUser: async () => undefined });
beforeEach(() => { sent.length = 0; });

const suffix = () => randomUUID().replaceAll("-", "");
const nonce = () => `slash-${suffix().slice(0, 20)}`;
const createdUserIds = [];

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `slash-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `sl_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team() {
  const [owner, ada, sam, lin, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Lin Chen", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Slash", slug: `sl-${suffix().slice(0, 20)}` });
  for (const member of [ada, sam, lin]) await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: member.id, role: "MEMBER" });
  const general = await prisma.conversation.findFirstOrThrow({ where: { workspaceId: ws.id, isGeneral: true } });
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: owner.id, title: "Launch plan", body: "What ships first?" } });
  // Setting up the team announces itself (members joining #general); the
  // checks below look only at what /decide published.
  sent.length = 0;
  return { ws, owner, ada, sam, lin, outsider, general, discussion };
}

// Conversations written directly: rows 2 and 4 build the services that create them.
async function conversation(t, kind, members, extra = {}) {
  const ids = [...new Set(members.map((member) => member.id))].sort();
  const created = await prisma.conversation.create({
    data: {
      workspaceId: t.ws.id, kind, createdById: members[0]?.id ?? null, createdByLabel: "Test", memberCount: ids.length,
      ...(kind === "PUBLIC_CHANNEL" || kind === "PRIVATE_CHANNEL" ? { name: `c-${suffix().slice(0, 12)}` } : { dmKey: ids.join(",") }),
      ...extra,
    },
  });
  await prisma.conversationMember.createMany({ data: ids.map((userId) => ({ conversationId: created.id, workspaceId: t.ws.id, userId })) });
  return created;
}

async function expectCode(promise, ...codes) {
  await assert.rejects(promise, (error) => {
    assert.ok(codes.includes(error.code), `expected ${codes.join(" or ")}, got ${error.code}: ${error.message}`);
    return true;
  });
}

const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));

// Before row 3's message service exists, posting refuses with
// SERVICE_UNAVAILABLE; the conversation half of these checks waits for it.
async function decideOrWait(context, caller, input) {
  try {
    return await caller.slash.decide(input);
  } catch (error) {
    if (error.code === "SERVICE_UNAVAILABLE") {
      context.skip("needs row 3's message service");
      return null;
    }
    throw error;
  }
}

after(async () => {
  setLiveDriverForTests(undefined);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("/decide in a channel posts one decision card and one proposal linked to it, once per nonce (FR-49)", async (context) => {
  const t = await team();
  const input = { workspaceId: t.ws.id, conversationId: t.general.id, question: "Ship the beta on Friday?", clientNonce: nonce() };
  const result = await decideOrWait(context, api(t.ada.id), input);
  if (!result) return;
  assert.ok(result.messageId);

  const cards = await prisma.message.findMany({ where: { conversationId: t.general.id, kind: "DECISION" } });
  assert.equal(cards.length, 1);
  assert.equal(cards[0].id, result.messageId);
  assert.equal(cards[0].authorId, t.ada.id);
  assert.equal(cards[0].body, "Ship the beta on Friday?");
  assert.deepEqual(cards[0].metadata, { decisionId: result.decisionId });

  const decision = await prisma.decision.findUniqueOrThrow({ where: { id: result.decisionId } });
  assert.equal(decision.type, "GENERAL");
  assert.equal(decision.question, "Ship the beta on Friday?");
  assert.equal(decision.createdById, t.ada.id);
  assert.equal(decision.ownerId, t.ada.id);
  assert.equal(decision.sourceMessageId, result.messageId);
  assert.equal(decision.sourceConversationId, t.general.id);
  assert.equal(decision.sourceDiscussionId, null);
  assert.equal(decision.sourceDiscussionTitle, "#general");

  // One activity event (the proposal), and the live notices other tabs use.
  const events = await prisma.activityEvent.findMany({ where: { workspaceId: t.ws.id, subjectId: decision.id } });
  assert.deepEqual(events.map((event) => event.kind), ["DECISION_PROMOTED_FROM_MESSAGE"]);
  const notices = published();
  assert.ok(notices.some((notice) => notice.k === "message.created" && notice.c === result.messageId && notice.channel === `ws:${t.ws.id}`));
  assert.ok(notices.some((notice) => notice.k === "decision.proposed" && notice.channel === `ws:${t.ws.id}`));
  assert.ok(notices.some((notice) => notice.k === "message.updated" && notice.c === result.messageId));

  // The record links back to the card for people who can read the channel.
  const record = await api(t.sam.id).decision.getById({ workspaceId: t.ws.id, decisionId: decision.id });
  assert.equal(record.conversationSource.visible, true);
  assert.equal(record.conversationSource.messageId, result.messageId);

  // A retry of the same run replays both.
  const again = await api(t.ada.id).slash.decide(input);
  assert.deepEqual(again, result);
  assert.equal(await prisma.message.count({ where: { conversationId: t.general.id, kind: "DECISION" } }), 1);
  assert.equal(await prisma.decision.count({ where: { workspaceId: t.ws.id } }), 1);
});

test("/decide in a direct message keeps the conversation private (FR-49, NFR-2)", async (context) => {
  const t = await team();
  const dm = await conversation(t, "DIRECT", [t.ada, t.sam]);
  const result = await decideOrWait(context, api(t.ada.id), { workspaceId: t.ws.id, conversationId: dm.id, question: "Move standup to 10:00?", clientNonce: nonce() });
  if (!result) return;
  const decision = await prisma.decision.findUniqueOrThrow({ where: { id: result.decisionId } });
  assert.equal(decision.sourceDiscussionTitle, "A direct message");
  assert.equal(decision.sourceConversationId, dm.id);

  // The card's notices go to the two participants' own channels only.
  const notices = published();
  const cardNotices = notices.filter((notice) => notice.t === dm.id);
  assert.ok(cardNotices.length > 0);
  assert.ok(cardNotices.every((notice) => notice.s === "p" && [`user:${t.ada.id}`, `user:${t.sam.id}`].includes(notice.channel)));
  assert.ok(notices.filter((notice) => notice.channel.startsWith("ws:")).every((notice) => notice.t !== dm.id && notice.c !== result.messageId));
  // The activity event names no conversation; the record hides the link from Lin.
  const event = await prisma.activityEvent.findFirstOrThrow({ where: { workspaceId: t.ws.id, subjectId: decision.id } });
  assert.equal(JSON.stringify(event.summary).includes(dm.id), false);
  assert.equal(JSON.stringify(event.summary).includes(result.messageId), false);
  const seenByLin = await api(t.lin.id).decision.getById({ workspaceId: t.ws.id, decisionId: decision.id });
  assert.equal(seenByLin.conversationSource.visible, false);
  assert.equal(seenByLin.conversationSource.messageId, null);
});

test("/decide in a discussion composer creates the proposal from it and posts nothing (FR-49)", async () => {
  const t = await team();
  const before = await prisma.message.count({ where: { workspaceId: t.ws.id } });
  const result = await api(t.sam.id).slash.decide({ workspaceId: t.ws.id, discussionId: t.discussion.id, question: "Launch in two phases?", clientNonce: nonce() });
  assert.equal(result.messageId, null);
  const decision = await prisma.decision.findUniqueOrThrow({ where: { id: result.decisionId } });
  assert.equal(decision.sourceDiscussionId, t.discussion.id);
  assert.equal(decision.sourceDiscussionTitle, "Launch plan");
  assert.equal(decision.sourceMessageId, null);
  assert.equal(decision.ownerId, t.sam.id);
  assert.equal(decision.type, "GENERAL");
  assert.equal(await prisma.message.count({ where: { workspaceId: t.ws.id } }), before);
  const events = await prisma.activityEvent.findMany({ where: { workspaceId: t.ws.id, subjectId: decision.id } });
  assert.deepEqual(events.map((event) => event.kind), ["DECISION_PROPOSED"]);
  assert.ok(published().some((notice) => notice.k === "decision.proposed" && notice.channel === `ws:${t.ws.id}`));
});

test("/decide checks who may post: outsiders, non-participants, archived channels (FR-49, NFR-7)", async () => {
  const t = await team();
  const question = "Who decides?";
  // Not in the workspace: nothing is revealed.
  await expectCode(api(t.outsider.id).slash.decide({ workspaceId: t.ws.id, discussionId: t.discussion.id, question, clientNonce: nonce() }), "NOT_FOUND", "FORBIDDEN");
  await expectCode(api(t.outsider.id).slash.decide({ workspaceId: t.ws.id, conversationId: t.general.id, question, clientNonce: nonce() }), "NOT_FOUND", "FORBIDDEN", "SERVICE_UNAVAILABLE");
  // A private conversation Lin is not in answers NOT_FOUND.
  const dm = await conversation(t, "DIRECT", [t.ada, t.sam]);
  const privateChannel = await conversation(t, "PRIVATE_CHANNEL", [t.ada, t.sam]);
  await expectCode(api(t.lin.id).slash.decide({ workspaceId: t.ws.id, conversationId: dm.id, question, clientNonce: nonce() }), "NOT_FOUND", "SERVICE_UNAVAILABLE");
  await expectCode(api(t.lin.id).slash.decide({ workspaceId: t.ws.id, conversationId: privateChannel.id, question, clientNonce: nonce() }), "NOT_FOUND", "SERVICE_UNAVAILABLE");
  // A public channel Lin has not joined: she can read it but not post.
  const open = await conversation(t, "PUBLIC_CHANNEL", [t.ada]);
  await expectCode(api(t.lin.id).slash.decide({ workspaceId: t.ws.id, conversationId: open.id, question, clientNonce: nonce() }), "FORBIDDEN", "NOT_FOUND", "SERVICE_UNAVAILABLE");
  // An archived channel takes no new cards.
  const archived = await conversation(t, "PUBLIC_CHANNEL", [t.ada], { archivedAt: new Date() });
  await expectCode(api(t.ada.id).slash.decide({ workspaceId: t.ws.id, conversationId: archived.id, question, clientNonce: nonce() }), "FORBIDDEN", "SERVICE_UNAVAILABLE");
  // One place only, and a question.
  await expectCode(api(t.ada.id).slash.decide({ workspaceId: t.ws.id, conversationId: t.general.id, discussionId: t.discussion.id, question, clientNonce: nonce() }), "BAD_REQUEST");
  await expectCode(api(t.ada.id).slash.decide({ workspaceId: t.ws.id, question, clientNonce: nonce() }), "BAD_REQUEST");
  await expectCode(api(t.ada.id).slash.decide({ workspaceId: t.ws.id, discussionId: t.discussion.id, question: "  ", clientNonce: nonce() }), "BAD_REQUEST");

  // A refused /decide writes nothing.
  assert.equal(await prisma.decision.count({ where: { workspaceId: t.ws.id } }), 0);
  assert.equal(await prisma.message.count({ where: { workspaceId: t.ws.id, kind: "DECISION" } }), 0);
});

test("a proposal that fails after the card was posted removes the card, and a retry posts a fresh one (FR-49, NFR-12)", async (context) => {
  const t = await team();
  const input = { workspaceId: t.ws.id, conversationId: t.general.id, question: "Retry me?", clientNonce: nonce() };
  const create = decisionService.create;
  decisionService.create = async () => { throw new Error("Database briefly unavailable."); };
  let failed = null;
  try {
    await api(t.ada.id).slash.decide(input);
  } catch (error) {
    failed = error;
  } finally {
    decisionService.create = create;
  }
  if (failed?.code === "SERVICE_UNAVAILABLE") { context.skip("needs row 3's message service"); return; }
  assert.ok(failed, "the run fails");
  // The card is gone and was never announced (a failed request publishes nothing).
  assert.equal(await prisma.message.count({ where: { conversationId: t.general.id, kind: "DECISION" } }), 0);
  assert.equal(published().some((notice) => notice.t === t.general.id), false);

  const result = await api(t.ada.id).slash.decide(input);
  assert.ok(result.messageId);
  assert.equal(await prisma.message.count({ where: { conversationId: t.general.id, kind: "DECISION", deletedAt: null } }), 1);
  assert.equal(await prisma.decision.count({ where: { workspaceId: t.ws.id } }), 1);
});
