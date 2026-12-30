import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Direct messages (real time TDD, test plan; FRD FR-11 to FR-15), real
// database: one conversation per pair and per set (also under concurrency),
// created only with its first message, message yourself, group size limits,
// leaving a group, close and reappear, the member picker, permissions, and
// private notices that never reach the workspace channel (FR-66, NFR-2).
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
const { messageService } = jiti("../services/message.service.ts");
const { decodeDraftKey, dmKey } = jiti("../../lib/realtime/codecs.ts");
// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
// Message notifications are dropped, not queued.
const { notificationQueue } = jiti("../queue/notification.queue.ts");
notificationQueue.add = async (_name, _payload, options) => ({ id: options?.jobId ?? randomUUID() });

const sent = [];
setLiveDriverForTests({ name: "local", publish: async (batches) => { sent.push(...batches); }, revokeUser: async () => undefined });
beforeEach(() => { sent.length = 0; });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `dm-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `dm_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team(extra = 0) {
  const [owner, ada, sam, lin, outsider, ...more] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Lin Wei", "Out Sider", ...Array.from({ length: extra }, (_, index) => `Extra Person ${index}`)].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Direct", slug: `dm-${suffix().slice(0, 20)}` });
  for (const member of [ada, sam, lin, ...more]) await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: member.id, role: "MEMBER" });
  return { ws, owner, ada, sam, lin, outsider, more };
}

async function expectCode(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    return true;
  });
}

const first = (t, userIds, body = "Hello") => ({ workspaceId: t.ws.id, userIds, body, clientNonce: randomUUID() });
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
const directCount = (t) => prisma.conversation.count({ where: { workspaceId: t.ws.id, kind: { in: ["DIRECT", "GROUP"] } } });

after(async () => {
  setLiveDriverForTests(undefined);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

// ---------------------------------------------------------------------------
// FR-11: one conversation per pair, created with its first message
// ---------------------------------------------------------------------------

test("opening a direct message answers a draft until the first message creates exactly one conversation for the pair (FR-11)", async () => {
  const t = await team();
  const draft = await api(t.ada.id).direct.open({ workspaceId: t.ws.id, userIds: [t.sam.id] });
  assert.equal(draft.conversationId, null);
  assert.deepEqual(decodeDraftKey(draft.draftKey), [t.sam.id]);
  assert.deepEqual(draft.participants.map((person) => person.label), ["Sam Okoro"]);
  assert.equal(await directCount(t), 0, "an empty draft conversation is not created");

  const created = await api(t.ada.id).direct.sendFirst(first(t, [t.sam.id], "Hi Sam"));
  assert.equal(created.message.body, "Hi Sam");
  const conversation = await prisma.conversation.findUniqueOrThrow({ where: { id: created.conversationId }, include: { members: true } });
  assert.equal(conversation.kind, "DIRECT");
  assert.equal(conversation.dmKey, dmKey([t.ada.id, t.sam.id]));
  assert.equal(conversation.memberCount, 2);
  assert.equal(conversation.createdByLabel, "Ada Lovelace");
  assert.deepEqual(conversation.members.map((member) => member.userId).sort(), [t.ada.id, t.sam.id].sort());
  // The first message is unread for Sam, and in his sidebar under Ada's name (FR-14).
  const samList = await api(t.sam.id).conversation.list({ workspaceId: t.ws.id });
  const samRow = samList.find((item) => item.id === conversation.id);
  assert.equal(samRow.label, "Ada Lovelace");
  assert.equal(samRow.unreadCount, 1);
  assert.deepEqual(samRow.participants.map((person) => person.id), [t.ada.id]);
  assert.equal((await api(t.ada.id).conversation.list({ workspaceId: t.ws.id })).find((item) => item.id === conversation.id).unreadCount, 0);

  // The conversation appears for both people, on their own channels only.
  const changed = published().filter((notice) => notice.k === "conversation.changed" && notice.t === conversation.id);
  assert.deepEqual([...new Set(changed.map((notice) => notice.channel))].sort(), [`user:${t.ada.id}`, `user:${t.sam.id}`].sort());
  assert.ok(changed.every((notice) => notice.s === "p"));
  assert.ok(published().every((notice) => !notice.channel.startsWith("ws:") || notice.t !== conversation.id), "nothing about the conversation on ws:");

  // Either person opens the same conversation, in any order of people.
  assert.deepEqual(await api(t.ada.id).direct.open({ workspaceId: t.ws.id, userIds: [t.sam.id] }), { conversationId: conversation.id, draftKey: null });
  assert.deepEqual(await api(t.sam.id).direct.open({ workspaceId: t.ws.id, userIds: [t.ada.id] }), { conversationId: conversation.id, draftKey: null });
  // A later first message goes to it rather than making a second one.
  const again = await api(t.sam.id).direct.sendFirst(first(t, [t.ada.id], "Hi Ada"));
  assert.equal(again.conversationId, conversation.id);
  assert.equal(await directCount(t), 1);
  assert.equal(await prisma.message.count({ where: { conversationId: conversation.id } }), 2);
});

test("two people sending first messages at once share one conversation, and a retried send is stored once (FR-11, NFR-12)", async () => {
  const t = await team();
  const results = await Promise.all([
    api(t.ada.id).direct.sendFirst(first(t, [t.sam.id], "From Ada")),
    api(t.sam.id).direct.sendFirst(first(t, [t.ada.id], "From Sam")),
    api(t.ada.id).direct.sendFirst(first(t, [t.sam.id], "Ada again")),
  ]);
  assert.equal(new Set(results.map((result) => result.conversationId)).size, 1);
  assert.equal(await directCount(t), 1);
  assert.equal(await prisma.message.count({ where: { conversationId: results[0].conversationId } }), 3);

  const input = first(t, [t.sam.id], "Once");
  const [one, two] = await Promise.all([api(t.ada.id).direct.sendFirst(input), api(t.ada.id).direct.sendFirst(input)]);
  assert.equal(one.message.id, two.message.id);
  assert.equal(await prisma.message.count({ where: { conversationId: results[0].conversationId, body: "Once" } }), 1);
});

test("a first message that fails leaves no conversation behind (F4)", async () => {
  const t = await team();
  const original = messageService.send;
  sent.length = 0;
  messageService.send = async () => { throw Object.assign(new Error("Refused"), { code: "BAD_REQUEST" }); };
  try {
    await assert.rejects(api(t.ada.id).direct.sendFirst(first(t, [t.sam.id])));
  } finally {
    messageService.send = original;
  }
  assert.equal(await directCount(t), 0);
  assert.equal(published().filter((notice) => notice.k === "conversation.changed").length, 0);
});

// ---------------------------------------------------------------------------
// FR-12, FR-13: groups and yourself
// ---------------------------------------------------------------------------

test("a group is one conversation per set of 3 to 9 people; a different set is a different conversation (FR-12)", async () => {
  const t = await team(6);
  const group = await api(t.ada.id).direct.sendFirst(first(t, [t.sam.id, t.lin.id], "Team"));
  const row = await prisma.conversation.findUniqueOrThrow({ where: { id: group.conversationId } });
  assert.equal(row.kind, "GROUP");
  assert.equal(row.memberCount, 3);
  assert.deepEqual(await api(t.lin.id).direct.open({ workspaceId: t.ws.id, userIds: [t.sam.id, t.ada.id] }), { conversationId: row.id, draftKey: null });

  // Adding a person starts the conversation for the new set.
  const bigger = await api(t.ada.id).direct.open({ workspaceId: t.ws.id, userIds: [t.sam.id, t.lin.id, t.owner.id] });
  assert.equal(bigger.conversationId, null);
  assert.equal(bigger.participants.length, 3);

  // Up to 8 others (9 people with you); a ninth other is refused.
  const eight = [t.sam.id, t.lin.id, t.owner.id, ...t.more.map((person) => person.id)].slice(0, 8);
  assert.equal(eight.length, 8);
  const largest = await api(t.ada.id).direct.sendFirst(first(t, eight, "Everyone"));
  assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: largest.conversationId } })).memberCount, 9);
  await expectCode(api(t.ada.id).direct.open({ workspaceId: t.ws.id, userIds: [...eight, t.more[5].id] }), "BAD_REQUEST");
  await expectCode(api(t.ada.id).direct.sendFirst(first(t, [...eight, t.more[5].id])), "BAD_REQUEST");
  await expectCode(api(t.ada.id).direct.open({ workspaceId: t.ws.id, userIds: [t.sam.id, t.sam.id] }), "BAD_REQUEST");
});

test("message yourself: a direct conversation with only you, on first use (FR-13)", async () => {
  const t = await team();
  const draft = await api(t.ada.id).direct.open({ workspaceId: t.ws.id, userIds: [] });
  assert.equal(draft.conversationId, null);
  assert.deepEqual(draft.participants, []);
  // Choosing yourself is the same as choosing nobody.
  const mine = await api(t.ada.id).direct.sendFirst(first(t, [t.ada.id], "Note to self"));
  const row = await prisma.conversation.findUniqueOrThrow({ where: { id: mine.conversationId }, include: { members: true } });
  assert.equal(row.kind, "DIRECT");
  assert.equal(row.dmKey, t.ada.id);
  assert.deepEqual(row.members.map((member) => member.userId), [t.ada.id]);
  const listed = (await api(t.ada.id).conversation.list({ workspaceId: t.ws.id })).find((item) => item.id === row.id);
  assert.equal(listed.label, "Ada Lovelace (you)");
  assert.equal(listed.self, true);
  assert.deepEqual(await api(t.ada.id).direct.open({ workspaceId: t.ws.id, userIds: [] }), { conversationId: row.id, draftKey: null });
  // Nobody else can reach it, managers included.
  await expectCode(api(t.owner.id).direct.leave({ workspaceId: t.ws.id, conversationId: row.id }), "NOT_FOUND");
});

test("leaving a group: the others see the leaver go, and the group stays the conversation for those still in it (FR-12)", async () => {
  const t = await team();
  const group = await api(t.ada.id).direct.sendFirst(first(t, [t.sam.id, t.lin.id, t.owner.id], "Plan"));
  const id = group.conversationId;
  sent.length = 0;
  await api(t.lin.id).direct.leave({ workspaceId: t.ws.id, conversationId: id });
  const row = await prisma.conversation.findUniqueOrThrow({ where: { id }, include: { members: true } });
  assert.equal(row.memberCount, 3);
  assert.deepEqual(row.members.map((member) => member.userId).sort(), [t.ada.id, t.sam.id, t.owner.id].sort());
  assert.equal(row.dmKey, dmKey([t.ada.id, t.sam.id, t.owner.id]));
  const line = await prisma.message.findFirstOrThrow({ where: { conversationId: id, kind: "SYSTEM" } });
  assert.equal(line.metadata.action, "left");

  // Everyone, the leaver included, hears about it on their own channel only.
  const changed = published().filter((notice) => notice.k === "conversation.changed" && notice.t === id);
  assert.deepEqual([...new Set(changed.map((notice) => notice.channel))].sort(), [t.ada.id, t.sam.id, t.owner.id, t.lin.id].map((userId) => `user:${userId}`).sort());
  assert.ok(published().every((notice) => !notice.channel.startsWith("ws:") || notice.t !== id));

  // Lin can no longer reach it; the remaining set opens it; the old set starts anew.
  await expectCode(api(t.lin.id).direct.leave({ workspaceId: t.ws.id, conversationId: id }), "NOT_FOUND");
  assert.deepEqual(await api(t.sam.id).direct.open({ workspaceId: t.ws.id, userIds: [t.ada.id, t.owner.id] }), { conversationId: id, draftKey: null });
  assert.equal((await api(t.lin.id).direct.open({ workspaceId: t.ws.id, userIds: [t.ada.id, t.sam.id, t.owner.id] })).conversationId, null);

  // Down to two, the group is detached: a direct message between them is its own conversation.
  await api(t.owner.id).direct.leave({ workspaceId: t.ws.id, conversationId: id });
  assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id } })).dmKey, `left:${id}`);
  assert.equal((await api(t.ada.id).direct.open({ workspaceId: t.ws.id, userIds: [t.sam.id] })).conversationId, null);

  // Direct messages and yourself are closed, not left.
  const pair = await api(t.ada.id).direct.sendFirst(first(t, [t.lin.id]));
  await expectCode(api(t.ada.id).direct.leave({ workspaceId: t.ws.id, conversationId: pair.conversationId }), "BAD_REQUEST");
});

test("leaving detaches the group when the remaining people already have a conversation (FR-12)", async () => {
  const t = await team();
  const trio = await api(t.ada.id).direct.sendFirst(first(t, [t.sam.id, t.lin.id]));
  const four = await api(t.ada.id).direct.sendFirst(first(t, [t.sam.id, t.lin.id, t.owner.id]));
  await api(t.owner.id).direct.leave({ workspaceId: t.ws.id, conversationId: four.conversationId });
  assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: four.conversationId } })).dmKey, `left:${four.conversationId}`);
  assert.deepEqual(await api(t.ada.id).direct.open({ workspaceId: t.ws.id, userIds: [t.sam.id, t.lin.id] }), { conversationId: trio.conversationId, draftKey: null });
});

// ---------------------------------------------------------------------------
// FR-14, FR-15: close and reappear, the picker, permissions
// ---------------------------------------------------------------------------

test("opening a conversation you closed brings it back to your sidebar, with a personal notice (FR-14)", async () => {
  const t = await team();
  const pair = await api(t.ada.id).direct.sendFirst(first(t, [t.sam.id]));
  await api(t.ada.id).conversation.hide({ workspaceId: t.ws.id, conversationId: pair.conversationId });
  assert.ok(!(await api(t.ada.id).conversation.list({ workspaceId: t.ws.id })).some((item) => item.id === pair.conversationId), "closed: gone from the sidebar");
  sent.length = 0;
  await api(t.ada.id).direct.open({ workspaceId: t.ws.id, userIds: [t.sam.id] });
  const member = await prisma.conversationMember.findUniqueOrThrow({ where: { conversationId_userId: { conversationId: pair.conversationId, userId: t.ada.id } } });
  assert.equal(member.hiddenAt, null);
  assert.ok((await api(t.ada.id).conversation.list({ workspaceId: t.ws.id })).some((item) => item.id === pair.conversationId), "back in the sidebar");
  assert.deepEqual(published().filter((notice) => notice.k === "conversation.changed").map((notice) => notice.channel), [`user:${t.ada.id}`]);
  // Opening one that is not closed announces nothing.
  sent.length = 0;
  await api(t.ada.id).direct.open({ workspaceId: t.ws.id, userIds: [t.sam.id] });
  assert.equal(published().length, 0);
  // Closed again, a new message brings it back (FR-14).
  await api(t.ada.id).conversation.hide({ workspaceId: t.ws.id, conversationId: pair.conversationId });
  await api(t.sam.id).message.send({ workspaceId: t.ws.id, conversationId: pair.conversationId, body: "Still there?", clientNonce: randomUUID() });
  const back = (await api(t.ada.id).conversation.list({ workspaceId: t.ws.id })).find((item) => item.id === pair.conversationId);
  assert.equal(back.unreadCount, 1);
});

test("the picker lists the workspace's members, you first, matching name or username (FR-15)", async () => {
  const t = await team();
  const everyone = await api(t.ada.id).direct.candidates({ workspaceId: t.ws.id });
  assert.equal(everyone[0].id, t.ada.id);
  assert.equal(everyone[0].self, true);
  assert.deepEqual(new Set(everyone.map((person) => person.id)), new Set([t.owner.id, t.ada.id, t.sam.id, t.lin.id]));
  const matching = await api(t.ada.id).direct.candidates({ workspaceId: t.ws.id, query: "okoro" });
  assert.deepEqual(matching.map((person) => person.label), ["Sam Okoro"]);
  assert.equal(matching[0].self, false);
  const byUsername = await api(t.ada.id).direct.candidates({ workspaceId: t.ws.id, query: `@${t.lin.username}` });
  assert.deepEqual(byUsername.map((person) => person.id), [t.lin.id]);
});

test("only members of the workspace message, and only its members (NFR-7)", async () => {
  const t = await team();
  await expectCode(api(t.outsider.id).direct.open({ workspaceId: t.ws.id, userIds: [t.ada.id] }), "FORBIDDEN");
  await expectCode(api(t.outsider.id).direct.sendFirst(first(t, [t.ada.id])), "FORBIDDEN");
  await expectCode(api(t.outsider.id).direct.candidates({ workspaceId: t.ws.id }), "FORBIDDEN");
  await expectCode(api(t.ada.id).direct.open({ workspaceId: t.ws.id, userIds: [t.outsider.id] }), "NOT_FOUND");
  await expectCode(api(t.ada.id).direct.sendFirst(first(t, [t.sam.id, t.outsider.id])), "NOT_FOUND");
  assert.equal(await directCount(t), 0);

  // A conversation in another workspace is not reached through this one.
  const other = await team();
  const elsewhere = await api(other.ada.id).direct.sendFirst(first(other, [other.sam.id, other.lin.id]));
  await expectCode(api(other.ada.id).direct.leave({ workspaceId: t.ws.id, conversationId: elsewhere.conversationId }), "FORBIDDEN");
  await expectCode(api(t.ada.id).direct.leave({ workspaceId: t.ws.id, conversationId: elsewhere.conversationId }), "NOT_FOUND");
});
