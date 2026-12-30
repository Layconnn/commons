import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Messages (real time TDD, test plan; FRD FR-16 to FR-27, NFR-3, NFR-12)
// against a real database: sending once per nonce under parallel retries,
// ordering and keyset pages without gaps while messages arrive, edits with
// history, deletion, reactions, quotes, files, mentions (@channel, @here and
// people outside the conversation), unread and mention counts, read state,
// levels and burst notifications, private notices staying off workspace
// channels, promoting a private message, moving messages to a discussion,
// and the seeded timing test.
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
const { planNotificationDeliveries } = jiti("../services/notification.service.ts");
const { movedDiscussionBody } = jiti("../services/message.service.ts");
const { attachmentService } = jiti("../services/files/attachment.service.ts");
// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
// Notification events are captured instead of queued.
const { notificationQueue } = jiti("../queue/notification.queue.ts");
const queued = [];
notificationQueue.add = async (name, payload, options) => { queued.push({ name, payload }); return { id: options.jobId }; };

const sent = [];
setLiveDriverForTests({ name: "local", publish: async (batches) => { sent.push(...batches); }, revokeUser: async () => undefined });
beforeEach(() => { sent.length = 0; queued.length = 0; });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const nonce = () => randomUUID();

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `msg-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `m_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team() {
  const [owner, admin, ada, sam, lin, outsider] = await Promise.all(["Olu Owner", "Ade Admin", "Ada Lovelace", "Sam Okoro", "Lin Wei", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Messages", slug: `msg-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: admin.id, role: "ADMIN" });
  for (const member of [ada, sam, lin]) await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: member.id, role: "MEMBER" });
  const general = await prisma.conversation.findFirstOrThrow({ where: { workspaceId: ws.id, isGeneral: true } });
  return { ws, owner, admin, ada, sam, lin, outsider, general };
}

// Conversations written directly: rows 2 and 4 own the services that create them.
async function conversation(t, kind, members, extra = {}) {
  const ids = [...new Set(members.map((member) => member.id))].sort();
  const created = await prisma.conversation.create({
    data: {
      workspaceId: t.ws.id, kind, createdById: members[0]?.id ?? null, createdByLabel: "Test", memberCount: ids.length,
      ...(kind === "PUBLIC_CHANNEL" || kind === "PRIVATE_CHANNEL" ? { name: `c-${suffix().slice(0, 12)}` } : { dmKey: ids.join(",") }),
      ...extra,
    },
  });
  // Read up to a minute ago, so everything sent in the test is unread.
  if (ids.length) await prisma.conversationMember.createMany({ data: ids.map((userId) => ({ conversationId: created.id, workspaceId: t.ws.id, userId, lastReadAt: new Date(Date.now() - 60_000) })) });
  return created;
}

const send = (who, conv, body, extra = {}) => withLiveChanges(() => api(who.id).message.send({ workspaceId: conv.workspaceId, conversationId: conv.id, body, clientNonce: nonce(), ...extra }));

async function expectCode(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    return true;
  });
}

const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
const plan = (event) => planNotificationDeliveries(event);
const messageEvents = () => queued.filter((job) => job.payload.kind === "message_created").map((job) => job.payload);
const pairs = (deliveries) => deliveries.map((delivery) => `${delivery.type}:${delivery.recipientUserId}`).sort();

after(async () => {
  setLiveDriverForTests(undefined);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

// ---------------------------------------------------------------------------
// FR-16, NFR-12: send once
// ---------------------------------------------------------------------------

test("a send is stored once even when retried in parallel, updates the conversation, and reopens it for everyone", async () => {
  const t = await team();
  const room = await conversation(t, "PUBLIC_CHANNEL", [t.ada, t.sam]);
  await prisma.conversationMember.update({ where: { conversationId_userId: { conversationId: room.id, userId: t.sam.id } }, data: { hiddenAt: new Date() } });
  const input = { workspaceId: t.ws.id, conversationId: room.id, body: "Hello **team**", clientNonce: nonce() };
  const results = await Promise.all([1, 2, 3, 4].map(() => api(t.ada.id).message.send(input)));
  assert.equal(new Set(results.map((item) => item.id)).size, 1);
  assert.equal(await prisma.message.count({ where: { conversationId: room.id } }), 1);
  const [item] = results;
  assert.equal(item.body, "Hello **team**");
  assert.equal(item.author.label, "Ada Lovelace");
  assert.equal(item.clientNonce, input.clientNonce);
  const stored = await prisma.conversation.findUniqueOrThrow({ where: { id: room.id } });
  assert.equal(stored.lastMessageAt.getTime(), new Date(item.createdAt).getTime());
  const ada = await prisma.conversationMember.findUniqueOrThrow({ where: { conversationId_userId: { conversationId: room.id, userId: t.ada.id } } });
  assert.equal(ada.lastReadAt.getTime(), new Date(item.createdAt).getTime(), "the sender has read their own message");
  const sam = await prisma.conversationMember.findUniqueOrThrow({ where: { conversationId_userId: { conversationId: room.id, userId: t.sam.id } } });
  assert.equal(sam.hiddenAt, null, "a new message reopens a closed conversation");
  // Others never see the author's nonce.
  assert.equal((await api(t.sam.id).message.get({ workspaceId: t.ws.id, messageId: item.id })).clientNonce, null);
  // The same nonce for another conversation is refused.
  const other = await conversation(t, "PUBLIC_CHANNEL", [t.ada]);
  await expectCode(api(t.ada.id).message.send({ ...input, conversationId: other.id }), "CONFLICT");
  // Empty and over-long text is refused by the shared schema.
  await expectCode(api(t.ada.id).message.send({ ...input, body: "  ", clientNonce: nonce() }), "BAD_REQUEST");
  await expectCode(api(t.ada.id).message.send({ ...input, body: "x".repeat(4001), clientNonce: nonce() }), "BAD_REQUEST");
});

test("only participants of an open conversation post; private ones answer NOT_FOUND to everyone else (NFR-7)", async () => {
  const t = await team();
  const open = await conversation(t, "PUBLIC_CHANNEL", [t.ada]);
  const closed = await conversation(t, "PRIVATE_CHANNEL", [t.ada]);
  const direct = await conversation(t, "DIRECT", [t.ada, t.sam]);
  const secret = await send(t.ada, closed, "Secret plan");
  await expectCode(send(t.sam, open, "Hi"), "FORBIDDEN");
  await expectCode(send(t.sam, closed, "Hi"), "NOT_FOUND");
  await expectCode(send(t.owner, direct, "Hi"), "NOT_FOUND");
  await expectCode(api(t.owner.id).message.list({ workspaceId: t.ws.id, conversationId: closed.id }), "NOT_FOUND");
  await expectCode(api(t.owner.id).message.get({ workspaceId: t.ws.id, messageId: secret.id }), "NOT_FOUND");
  await expectCode(api(t.outsider.id).message.list({ workspaceId: t.ws.id, conversationId: open.id }), "NOT_FOUND");
  // A public channel reads for any member.
  assert.deepEqual((await api(t.sam.id).message.list({ workspaceId: t.ws.id, conversationId: open.id })).items, []);
  // A quote must come from the same conversation.
  await expectCode(send(t.ada, direct, "Reply", { replyToId: secret.id }), "BAD_REQUEST");
  await prisma.conversation.update({ where: { id: open.id }, data: { archivedAt: new Date() } });
  await expectCode(send(t.ada, open, "Archived"), "FORBIDDEN");
});

// ---------------------------------------------------------------------------
// FR-17: history pages
// ---------------------------------------------------------------------------

test("history comes newest page first, 50 at a time, without gaps or duplicates while messages arrive", async () => {
  const t = await team();
  const room = await conversation(t, "PUBLIC_CHANNEL", [t.ada, t.sam]);
  const base = Date.now() - 3_600_000;
  // Pairs share a timestamp, so ties break on id.
  await prisma.message.createMany({ data: Array.from({ length: 120 }, (_, index) => ({ workspaceId: t.ws.id, conversationId: room.id, authorId: t.ada.id, authorLabel: "Ada", body: `m${index}`, createdAt: new Date(base + Math.floor(index / 2) * 1000) })) });
  const first = await api(t.sam.id).message.list({ workspaceId: t.ws.id, conversationId: room.id });
  assert.equal(first.items.length, 50);
  assert.ok(first.nextCursor);
  // New messages arrive while the reader pages back.
  await Promise.all([1, 2, 3].map((index) => send(t.ada, room, `live ${index}`)));
  const second = await api(t.sam.id).message.list({ workspaceId: t.ws.id, conversationId: room.id, cursor: first.nextCursor });
  const third = await api(t.sam.id).message.list({ workspaceId: t.ws.id, conversationId: room.id, cursor: second.nextCursor });
  assert.equal(third.nextCursor, null);
  const ids = [...third.items, ...second.items, ...first.items].map((item) => item.id);
  assert.equal(ids.length, 120);
  assert.equal(new Set(ids).size, 120);
  const all = await prisma.message.findMany({ where: { conversationId: room.id, body: { startsWith: "m" } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true } });
  assert.deepEqual(ids, all.map((row) => row.id), "pages join oldest to newest in order");

  // since() appends what is new after the newest one the view has.
  const newest = first.items.at(-1);
  const after = await api(t.sam.id).message.since({ workspaceId: t.ws.id, conversationId: room.id, afterId: newest.id });
  assert.equal(after.filter((item) => item.body.startsWith("live")).length, 3);
  assert.ok(after.every((item) => item.id !== newest.id));
  await expectCode(api(t.sam.id).message.list({ workspaceId: t.ws.id, conversationId: room.id, cursor: "not-a-cursor" }), "BAD_REQUEST");
});

// ---------------------------------------------------------------------------
// FR-18, FR-19, FR-20, FR-22: edit, delete, reactions, quotes
// ---------------------------------------------------------------------------

test("edits keep history and only the author edits; deleting wipes text, history, reactions and quotes", async () => {
  const t = await team();
  const room = await conversation(t, "PUBLIC_CHANNEL", [t.ada, t.sam]);
  const original = await send(t.ada, room, "Ship Friday");
  await expectCode(api(t.sam.id).message.edit({ workspaceId: t.ws.id, messageId: original.id, body: "Hijack" }), "FORBIDDEN");
  sent.length = 0;
  const edited = await withLiveChanges(() => api(t.ada.id).message.edit({ workspaceId: t.ws.id, messageId: original.id, body: "Ship Monday" }));
  assert.equal(edited.body, "Ship Monday");
  assert.ok(edited.editedAt);
  assert.ok(published().some((notice) => notice.k === "message.updated" && notice.c === original.id && notice.channel === `ws:${t.ws.id}`));
  await api(t.ada.id).message.edit({ workspaceId: t.ws.id, messageId: original.id, body: "Ship Tuesday" });
  const history = await api(t.sam.id).message.history({ workspaceId: t.ws.id, messageId: original.id });
  assert.deepEqual(history.map((version) => version.body), ["Ship Tuesday", "Ship Monday", "Ship Friday"]);
  assert.ok(history.every((version) => version.editorLabel === "Ada Lovelace"));

  const reply = await send(t.sam, room, "Agreed", { replyToId: original.id });
  assert.deepEqual(reply.replyTo, { id: original.id, authorLabel: "Ada Lovelace", preview: "Ship Tuesday", deleted: false });

  // Reactions toggle; counts and names come back.
  const reacted = await api(t.sam.id).message.react({ workspaceId: t.ws.id, messageId: original.id, emoji: "👍" });
  assert.deepEqual(reacted.reactions, [{ emoji: "👍", count: 1, mine: true, people: ["You"] }]);
  await api(t.ada.id).message.react({ workspaceId: t.ws.id, messageId: original.id, emoji: "👍" });
  const seen = await api(t.ada.id).message.get({ workspaceId: t.ws.id, messageId: original.id });
  assert.deepEqual(seen.reactions[0], { emoji: "👍", count: 2, mine: true, people: ["You", "Sam Okoro"] });
  const undone = await api(t.ada.id).message.react({ workspaceId: t.ws.id, messageId: original.id, emoji: "👍" });
  assert.equal(undone.reactions[0].count, 1);
  // A member who is not in the channel reads but does not react.
  await expectCode(api(t.lin.id).message.react({ workspaceId: t.ws.id, messageId: original.id, emoji: "🎉" }), "FORBIDDEN");

  // Only the author deletes, or a manager in a channel.
  await expectCode(api(t.sam.id).message.delete({ workspaceId: t.ws.id, messageId: original.id }), "FORBIDDEN");
  await api(t.admin.id).message.delete({ workspaceId: t.ws.id, messageId: original.id });
  const gone = await api(t.sam.id).message.get({ workspaceId: t.ws.id, messageId: original.id });
  assert.equal(gone.body, "");
  assert.ok(gone.deletedAt);
  assert.deepEqual(gone.reactions, []);
  assert.equal(await prisma.messageRevision.count({ where: { messageId: original.id } }), 0);
  assert.equal(await prisma.reaction.count({ where: { messageId: original.id } }), 0);
  assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: original.id } })).body, "");
  assert.deepEqual(await api(t.sam.id).message.history({ workspaceId: t.ws.id, messageId: original.id }), []);
  const quoted = await api(t.sam.id).message.get({ workspaceId: t.ws.id, messageId: reply.id });
  assert.deepEqual(quoted.replyTo, { id: original.id, authorLabel: "Ada Lovelace", preview: "", deleted: true });

  // In a direct message, managers have no delete bypass.
  const direct = await conversation(t, "DIRECT", [t.admin, t.sam]);
  const mine = await send(t.sam, direct, "Between us");
  await expectCode(api(t.admin.id).message.delete({ workspaceId: t.ws.id, messageId: mine.id }), "FORBIDDEN");
});

test("files show on a message, download only for people who can read it, and go with it (FR-21)", async () => {
  const t = await team();
  const closed = await conversation(t, "PRIVATE_CHANNEL", [t.ada]);
  const item = await send(t.ada, closed, "With a file");
  // A file claimed by the message, as attachmentService.attach does.
  const file = await prisma.attachment.create({ data: { workspaceId: t.ws.id, uploaderId: t.ada.id, key: `files/${t.ws.id}/${suffix()}`, fileName: "plan.pdf", contentType: "application/pdf", size: 10, status: "ATTACHED", messageId: item.id } });
  const shown = await api(t.ada.id).message.get({ workspaceId: t.ws.id, messageId: item.id });
  assert.deepEqual(shown.attachments, [{ id: file.id, fileName: "plan.pdf", contentType: "application/pdf", size: 10 }]);
  const storage = { signDownload: async () => "https://storage.example/signed" };
  assert.equal(await attachmentService.downloadUrl(t.ada.id, file.id, { storage }), "https://storage.example/signed");
  await assert.rejects(attachmentService.downloadUrl(t.sam.id, file.id, { storage }), (error) => error.code === "NOT_FOUND");
  await api(t.ada.id).message.delete({ workspaceId: t.ws.id, messageId: item.id });
  assert.equal(await prisma.attachment.count({ where: { id: file.id } }), 0);
});

// ---------------------------------------------------------------------------
// FR-23: mentions
// ---------------------------------------------------------------------------

test("mentions: participants, members outside a public channel, never outsiders of a private one, @channel and @here", async () => {
  const t = await team();
  const open = await conversation(t, "PUBLIC_CHANNEL", [t.ada, t.sam]);
  const said = await send(t.ada, open, `Thoughts @${t.sam.username} and @${t.lin.username}?`);
  assert.deepEqual(said.mentionNotices.notInConversation.map((person) => person.id), [t.lin.id]);
  assert.deepEqual(said.mentionNotices.cannotSee, []);
  const rows = await prisma.messageMention.findMany({ where: { messageId: said.id }, select: { userId: true } });
  assert.deepEqual(rows.map((row) => row.userId).sort(), [t.sam.id, t.lin.id].sort());
  // Lin, outside the public channel, is notified too.
  assert.deepEqual(pairs(await plan(messageEvents().at(-1))), [`MENTION:${t.lin.id}`, `MENTION:${t.sam.id}`].sort());

  const closed = await conversation(t, "PRIVATE_CHANNEL", [t.ada, t.sam]);
  const secret = await send(t.ada, closed, `FYI @${t.lin.username}`);
  assert.deepEqual(secret.mentionNotices.cannotSee.map((person) => person.id), [t.lin.id]);
  assert.equal(await prisma.messageMention.count({ where: { messageId: secret.id } }), 0);

  const everyone = await send(t.sam, closed, "Heads up @channel");
  assert.deepEqual((await prisma.messageMention.findMany({ where: { messageId: everyone.id } })).map((row) => row.userId), [t.ada.id]);

  // @here: only people Active (the Redis presence mirror).
  const room = await conversation(t, "PUBLIC_CHANNEL", [t.ada, t.sam, t.lin]);
  await redis.set(`presence:${t.sam.id}`, JSON.stringify({ visible: true, state: "active" }), "EX", 60);
  const here = await send(t.ada, room, "Anyone @here?");
  assert.deepEqual((await prisma.messageMention.findMany({ where: { messageId: here.id } })).map((row) => row.userId), [t.sam.id]);
  await redis.del(`presence:${t.sam.id}`);

  // Above 50 participants @channel is for managers only.
  await prisma.conversation.update({ where: { id: room.id }, data: { memberCount: 51 } });
  await expectCode(send(t.ada, room, "All @channel"), "BAD_REQUEST");
  await prisma.conversationMember.create({ data: { conversationId: room.id, workspaceId: t.ws.id, userId: t.admin.id } });
  await send(t.admin, room, "All @channel");

  // An edit notifies only the newly mentioned.
  const draft = await send(t.ada, room, `Hi @${t.sam.username}`);
  queued.length = 0;
  await api(t.ada.id).message.edit({ workspaceId: t.ws.id, messageId: draft.id, body: `Hi @${t.sam.username} and @${t.lin.username}` });
  const [event] = messageEvents();
  assert.deepEqual(event.mentionUserIds, [t.lin.id]);
  assert.deepEqual(pairs(await plan(event)), [`MENTION:${t.lin.id}`]);
});

// ---------------------------------------------------------------------------
// FR-24, FR-25, FR-65: unread, read state, levels, notifications
// ---------------------------------------------------------------------------

test("unread and mention counts, mark read in every tab, mark unread, levels and close (FR-24, FR-25)", async () => {
  const t = await team();
  const room = await conversation(t, "PUBLIC_CHANNEL", [t.ada, t.sam]);
  const direct = await conversation(t, "DIRECT", [t.ada, t.sam]);
  await send(t.ada, room, "One");
  await send(t.ada, room, `Two @${t.sam.username}`);
  const three = await send(t.ada, room, "Three");
  await api(t.ada.id).message.delete({ workspaceId: t.ws.id, messageId: three.id });
  await send(t.ada, direct, "Psst");

  const list = await api(t.sam.id).conversation.list({ workspaceId: t.ws.id });
  const summary = list.find((item) => item.id === room.id);
  assert.equal(summary.unreadCount, 2, "deleted messages do not count");
  assert.equal(summary.mentionCount, 1);
  assert.equal(summary.notifyLevel, "MENTIONS");
  assert.equal(summary.label, `#${room.name}`);
  const dm = list.find((item) => item.id === direct.id);
  assert.equal(dm.label, "Ada Lovelace");
  assert.deepEqual(dm.participants.map((person) => person.id), [t.ada.id]);
  assert.equal(dm.notifyLevel, "ALL");
  assert.equal(dm.unreadCount, 1);
  assert.ok(list.some((item) => item.id === t.general.id));
  // Your own messages are never unread.
  assert.equal((await api(t.ada.id).conversation.list({ workspaceId: t.ws.id })).find((item) => item.id === room.id).unreadCount, 0);

  // A notification for the conversation is read with it; the read is personal.
  await prisma.notification.create({ data: { dedupeKey: `t:${suffix()}`, recipientUserId: t.sam.id, workspaceId: t.ws.id, type: "MENTION", message: "x", conversationId: room.id } });
  sent.length = 0;
  await withLiveChanges(() => api(t.sam.id).conversation.markRead({ workspaceId: t.ws.id, conversationId: room.id }));
  assert.equal(await prisma.notification.count({ where: { recipientUserId: t.sam.id, conversationId: room.id, readAt: null } }), 0);
  assert.deepEqual(published().filter((notice) => notice.k === "conversation.read").map((notice) => notice.channel), [`user:${t.sam.id}`]);
  const read = (await api(t.sam.id).conversation.list({ workspaceId: t.ws.id })).find((item) => item.id === room.id);
  assert.equal(read.unreadCount, 0);
  assert.equal(read.mentionCount, 0);

  // Mark unread from a message: it and everything after count again.
  const page = await api(t.sam.id).message.list({ workspaceId: t.ws.id, conversationId: room.id });
  const two = page.items.find((item) => item.body.startsWith("Two"));
  await api(t.sam.id).conversation.markUnread({ workspaceId: t.ws.id, conversationId: room.id, messageId: two.id });
  const again = (await api(t.sam.id).conversation.list({ workspaceId: t.ws.id })).find((item) => item.id === room.id);
  assert.equal(again.unreadCount, 1);
  assert.equal(again.mentionCount, 1);
  // Reading never moves backwards.
  const one = page.items.find((item) => item.body === "One");
  await api(t.sam.id).conversation.markRead({ workspaceId: t.ws.id, conversationId: room.id, messageId: one.id });
  assert.equal((await api(t.sam.id).conversation.list({ workspaceId: t.ws.id })).find((item) => item.id === room.id).unreadCount, 1);

  await api(t.sam.id).conversation.setNotifyLevel({ workspaceId: t.ws.id, conversationId: room.id, level: "NOTHING" });
  assert.equal((await api(t.sam.id).conversation.get({ workspaceId: t.ws.id, conversationId: room.id })).notifyLevel, "NOTHING");

  // Close hides it until a new message arrives.
  await api(t.sam.id).conversation.hide({ workspaceId: t.ws.id, conversationId: direct.id });
  assert.ok((await api(t.sam.id).conversation.list({ workspaceId: t.ws.id })).every((item) => item.id !== direct.id));
  await send(t.ada, direct, "Back");
  assert.ok((await api(t.sam.id).conversation.list({ workspaceId: t.ws.id })).some((item) => item.id === direct.id));

  await expectCode(api(t.owner.id).conversation.markRead({ workspaceId: t.ws.id, conversationId: direct.id }), "NOT_FOUND");
  await expectCode(api(t.lin.id).conversation.setNotifyLevel({ workspaceId: t.ws.id, conversationId: room.id, level: "ALL" }), "FORBIDDEN");
  await expectCode(api(t.outsider.id).conversation.list({ workspaceId: t.ws.id }), "NOT_FOUND");
});

test("the conversation page's detail and permissions per kind", async () => {
  const t = await team();
  const general = await api(t.sam.id).conversation.get({ workspaceId: t.ws.id, conversationId: t.general.id });
  assert.equal(general.participant, true);
  assert.deepEqual(general.can, { post: true, join: false, leave: false, addPeople: true, removePeople: false, rename: false, editTopic: true, archive: false });
  const open = await conversation(t, "PUBLIC_CHANNEL", [t.ada]);
  const visitor = await api(t.sam.id).conversation.get({ workspaceId: t.ws.id, conversationId: open.id });
  assert.equal(visitor.participant, false);
  assert.equal(visitor.can.join, true);
  assert.equal(visitor.can.post, false);
  const self = await conversation(t, "DIRECT", [t.ada]);
  const notes = await api(t.ada.id).conversation.get({ workspaceId: t.ws.id, conversationId: self.id });
  assert.equal(notes.self, true);
  assert.equal(notes.label, "Ada Lovelace (you)");
  const group = await conversation(t, "GROUP", [t.ada, t.sam, t.lin]);
  assert.equal((await api(t.ada.id).conversation.get({ workspaceId: t.ws.id, conversationId: group.id })).label, "Sam and Lin");
});

test("notifications: one per unread burst on All, mentions by level, nothing for the sender or deleted messages (FR-25, FR-65)", async () => {
  const t = await team();
  const direct = await conversation(t, "DIRECT", [t.ada, t.sam]);
  await send(t.ada, direct, "First");
  await send(t.ada, direct, "Second");
  const [firstEvent, secondEvent] = messageEvents();
  const first = await plan(firstEvent);
  const second = await plan(secondEvent);
  assert.deepEqual(pairs(first), [`DIRECT_MESSAGE:${t.sam.id}`]);
  assert.equal(first[0].dedupeKey, second[0].dedupeKey, "one notification per unread burst");
  assert.equal(first[0].conversationId, direct.id);
  assert.equal(first[0].message, "Ada Lovelace sent you a message.");
  // After reading, a new burst starts.
  await api(t.sam.id).conversation.markRead({ workspaceId: t.ws.id, conversationId: direct.id });
  queued.length = 0;
  await send(t.ada, direct, "Third");
  const [third] = await plan(messageEvents()[0]);
  assert.notEqual(third.dedupeKey, first[0].dedupeKey);

  // Channels: Mentions by default; All gets a channel notification; Nothing keeps only mentions by name.
  const room = await conversation(t, "PUBLIC_CHANNEL", [t.ada, t.sam, t.lin, t.admin]);
  await prisma.conversationMember.update({ where: { conversationId_userId: { conversationId: room.id, userId: t.lin.id } }, data: { notifyLevel: "ALL" } });
  await prisma.conversationMember.update({ where: { conversationId_userId: { conversationId: room.id, userId: t.admin.id } }, data: { notifyLevel: "NOTHING" } });
  queued.length = 0;
  await send(t.ada, room, "Plain update");
  assert.deepEqual(pairs(await plan(messageEvents()[0])), [`CHANNEL_MESSAGE:${t.lin.id}`]);
  queued.length = 0;
  await send(t.ada, room, `Ping @channel and @${t.admin.username}`);
  assert.deepEqual(pairs(await plan(messageEvents()[0])), [`MENTION:${t.admin.id}`, `MENTION:${t.lin.id}`, `MENTION:${t.sam.id}`].sort());
  queued.length = 0;
  await send(t.ada, room, "Again @channel");
  const muted = await plan(messageEvents()[0]);
  assert.ok(muted.every((delivery) => delivery.recipientUserId !== t.admin.id), "Nothing: no @channel");
  assert.ok(muted.every((delivery) => delivery.recipientUserId !== t.ada.id), "never the sender");
  // A message deleted before the job runs notifies nobody.
  const gone = messageEvents()[0];
  await api(t.ada.id).message.delete({ workspaceId: t.ws.id, messageId: gone.messageId });
  assert.deepEqual(await plan(gone), []);
});

// ---------------------------------------------------------------------------
// NFR-2: private notices
// ---------------------------------------------------------------------------

test("a private conversation's notices go only to its participants' own channels; a public channel's to the workspace", async () => {
  const t = await team();
  const closed = await conversation(t, "PRIVATE_CHANNEL", [t.ada, t.sam]);
  const open = await conversation(t, "PUBLIC_CHANNEL", [t.ada]);
  sent.length = 0;
  const item = await send(t.ada, closed, "Quiet");
  await withLiveChanges(() => api(t.sam.id).message.react({ workspaceId: t.ws.id, messageId: item.id, emoji: "👀" }));
  const notices = published().filter((notice) => notice.t === closed.id || notice.c === item.id);
  assert.ok(notices.length >= 3);
  assert.ok(notices.every((notice) => notice.channel.startsWith("user:") && notice.s === "p"));
  assert.deepEqual([...new Set(notices.filter((notice) => notice.k === "message.created").map((notice) => notice.channel))].sort(), [`user:${t.ada.id}`, `user:${t.sam.id}`].sort());
  sent.length = 0;
  await send(t.ada, open, "Loud");
  assert.deepEqual(published().filter((notice) => notice.k === "message.created").map((notice) => notice.channel), [`ws:${t.ws.id}`]);
});

// ---------------------------------------------------------------------------
// FR-26, FR-27: promote and move
// ---------------------------------------------------------------------------

test("promoting a private message keeps its quote, links back only for participants, and badges the message (FR-26)", async () => {
  const t = await team();
  const closed = await conversation(t, "PRIVATE_CHANNEL", [t.ada, t.sam]);
  const item = await send(t.sam, closed, "Should we ship on Friday?\nSupport is thin.");
  sent.length = 0;
  const decision = await withLiveChanges(() => api(t.ada.id).decision.create({ workspaceId: t.ws.id, question: "Ship on Friday", idempotencyKey: randomUUID(), sourceMessageId: item.id, sourceQuote: "ship on Friday" }));
  const stored = await prisma.decision.findUniqueOrThrow({ where: { id: decision.id } });
  assert.equal(stored.sourceMessageId, item.id);
  assert.equal(stored.sourceConversationId, closed.id);
  assert.equal(stored.sourceQuote, "ship on Friday");
  assert.equal(stored.sourceDiscussionTitle, "A private channel");
  assert.ok(published().some((notice) => notice.k === "message.updated" && notice.c === item.id && notice.channel === `user:${t.sam.id}`));
  assert.ok(published().every((notice) => notice.channel.startsWith("user:") || !notice.t), "nothing names the conversation on ws:");
  assert.deepEqual((await api(t.sam.id).message.get({ workspaceId: t.ws.id, messageId: item.id })).promotedDecision, { id: decision.id, question: "Ship on Friday" });
  const forSam = await api(t.sam.id).decision.getById({ workspaceId: t.ws.id, decisionId: decision.id });
  assert.equal(forSam.conversationSource.visible, true);
  assert.equal(forSam.conversationSource.messageId, item.id);
  const forLin = await api(t.lin.id).decision.getById({ workspaceId: t.ws.id, decisionId: decision.id });
  assert.deepEqual({ ...forLin.conversationSource }, { visible: false, conversationId: null, messageId: null, title: "A private conversation", quote: "ship on Friday" });
  // Lin cannot promote what she cannot see.
  await expectCode(api(t.lin.id).decision.create({ workspaceId: t.ws.id, question: "Sneaky", idempotencyKey: randomUUID(), sourceMessageId: item.id }), "NOT_FOUND");
  // The quote stays when the message goes (H2 FR-3).
  await api(t.sam.id).message.delete({ workspaceId: t.ws.id, messageId: item.id });
  assert.equal((await prisma.decision.findUniqueOrThrow({ where: { id: decision.id } })).sourceQuote, "ship on Friday");
});

test("moving messages to a discussion quotes them with authors and links, and posts a system line (FR-27)", async () => {
  const t = await team();
  const room = await conversation(t, "PUBLIC_CHANNEL", [t.ada, t.sam]);
  const first = await send(t.ada, room, "Launch on the 5th?");
  const second = await send(t.sam, room, "Docs aren't ready.");
  const other = await conversation(t, "PUBLIC_CHANNEL", [t.ada]);
  const stray = await send(t.ada, other, "Unrelated");
  await expectCode(api(t.ada.id).message.moveToDiscussion({ workspaceId: t.ws.id, messageId: first.id, title: "Launch date", followingIds: [stray.id] }), "BAD_REQUEST");
  // A member who is not in the channel reads it but does not move it.
  await expectCode(api(t.lin.id).message.moveToDiscussion({ workspaceId: t.ws.id, messageId: first.id, title: "Launch date" }), "FORBIDDEN");
  sent.length = 0;
  const { discussionId } = await withLiveChanges(() => api(t.sam.id).message.moveToDiscussion({ workspaceId: t.ws.id, messageId: first.id, title: "Launch date", followingIds: [second.id] }));
  const discussion = await prisma.discussion.findUniqueOrThrow({ where: { id: discussionId } });
  assert.equal(discussion.title, "Launch date");
  assert.ok(discussion.body.startsWith(`Moved from #${room.name}.`));
  assert.ok(discussion.body.includes("**Ada Lovelace**"));
  assert.ok(discussion.body.includes("> Launch on the 5th?"));
  assert.ok(discussion.body.includes("> Docs aren't ready."));
  assert.ok(discussion.body.includes(`/workspace/${t.ws.id}/c/${room.id}?m=${second.id}`));
  const page = await api(t.ada.id).message.list({ workspaceId: t.ws.id, conversationId: room.id });
  const line = page.items.at(-1);
  assert.equal(line.kind, "SYSTEM");
  assert.equal(line.body, "Sam Okoro started a discussion: Launch date");
  assert.equal(line.metadata.discussionId, discussionId);
  assert.ok(published().some((notice) => notice.k === "message.created" && notice.c === line.id));
  // Sam's message is unread for Ada; the system line is not.
  assert.equal((await api(t.ada.id).conversation.list({ workspaceId: t.ws.id })).find((item) => item.id === room.id).unreadCount, 1);
  // The body always fits a discussion.
  const long = movedDiscussionBody({ source: "#x", workspaceId: "w", conversationId: "c", messages: Array.from({ length: 21 }, (_, index) => ({ id: `m${index}`, authorLabel: "Ada", body: "x".repeat(4000), createdAt: new Date() })) });
  assert.ok(long.length <= 5000);
});

// ---------------------------------------------------------------------------
// NFR-3: seeded timing
// ---------------------------------------------------------------------------

test("seeded workspace of 100,000 messages: conversation.list (50 conversations) under 150 ms and message.list under 200 ms at p95", { timeout: 300_000 }, async () => {
  const t = await team();
  const rooms = [];
  for (let index = 0; index < 60; index += 1) rooms.push(await conversation(t, "PUBLIC_CHANNEL", index < 49 ? [t.ada, t.sam] : [t.sam]));
  await prisma.$executeRawUnsafe(`
    INSERT INTO "Message" ("id", "workspaceId", "conversationId", "authorId", "authorLabel", "kind", "body", "createdAt", "updatedAt")
    SELECT 'cseed' || md5(random()::text || n::text), $1, ($2::text[])[1 + (n % 60)], $3, 'Sam', 'USER', 'Seeded message ' || n,
      now() - (n || ' seconds')::interval, now()
    FROM generate_series(1, 100000) AS n
  `, t.ws.id, rooms.map((room) => room.id), t.sam.id);
  await prisma.conversationMember.updateMany({ where: { userId: t.ada.id, workspaceId: t.ws.id }, data: { lastReadAt: new Date(0) } });
  await prisma.$executeRawUnsafe(`ANALYZE "Message"`);
  const p95 = async (call) => {
    await call();
    const times = [];
    for (let run = 0; run < 20; run += 1) {
      const started = performance.now();
      await call();
      times.push(performance.now() - started);
    }
    times.sort((a, b) => a - b);
    return times[Math.ceil(times.length * 0.95) - 1];
  };
  const caller = api(t.ada.id);
  const listed = await caller.conversation.list({ workspaceId: t.ws.id });
  assert.equal(listed.length, 50, "49 channels and #general");
  assert.ok(listed.some((item) => item.unreadCount === 100), "counts stop at 100");
  const listTime = await p95(() => caller.conversation.list({ workspaceId: t.ws.id }));
  const pageTime = await p95(() => caller.message.list({ workspaceId: t.ws.id, conversationId: rooms[0].id }));
  console.log(JSON.stringify({ conversationListP95: Math.round(listTime), messageListP95: Math.round(pageTime) }));
  assert.ok(listTime < 150, `conversation.list p95 ${listTime.toFixed(1)} ms`);
  assert.ok(pageTime < 200, `message.list p95 ${pageTime.toFixed(1)} ms`);
});
