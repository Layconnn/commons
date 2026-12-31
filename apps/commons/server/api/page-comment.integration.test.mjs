import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Block comments, row 6 (H4 TDD, test plan; FRD F9, FR-34 to FR-38, NFR-2,
// NFR-7) against a real database: the thread lifecycle (create on a range or a
// block, reply, edit, delete, a thread that disappears with its last comment,
// resolve and reopen), the permissions table (readers of Locked pages
// comment; resolve by the thread's creator and editors; own edits; managers
// delete any; private pages and outsiders answer NOT_FOUND; the trash
// refuses writes), live notices (page.comments with g, a private page's only
// on its creator's channel), notifications (PAGE_COMMENT once per thread
// until read, PAGE_MENTION for mentioned readers, never the author, never for
// unreadable pages) and the Home's "Needs you" items with Done.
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
const { deliverNotification } = jiti("../queue/notification.processor.ts");

// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
const queued = [];
notificationQueue.add = async (_name, payload, options) => { queued.push(payload); return { id: options.jobId }; };

// Notices as the live driver would send them.
const sent = [];
setLiveDriverForTests({
  name: "local",
  publish: async (batches) => { sent.push(...batches); },
  revokeUser: async () => undefined,
  publishDoc: async () => undefined,
});
beforeEach(() => { sent.length = 0; queued.length = 0; });
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `pc-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `pc_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team() {
  const [owner, admin, ada, sam, outsider] = await Promise.all(["Olu Owner", "Ade Admin", "Ada Lovelace", "Sam Okoro", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Comments", slug: `pc-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: admin.id, role: "ADMIN" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  return { ws, owner, admin, ada, sam, outsider };
}

let positionCounter = 100;
// Pages written directly: row 2 builds the service that creates them.
async function page(t, creator, extra = {}) {
  positionCounter += 1;
  return prisma.page.create({
    data: {
      workspaceId: t.ws.id, position: String(positionCounter), title: extra.title ?? "Runbook", createdById: creator.id, createdByLabel: creator.name,
      ownerId: creator.id, ...extra,
    },
  });
}

async function expectCode(promise, code, pattern) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

// Base64 relative positions, as the editor sends them (opaque to the server).
const range = { anchorStart: "AQIDBAU=", anchorEnd: "BgcICQo=" };
const onRange = (pageId, body, quote = "ship on Friday") => ({ pageId, blockId: "b-1", quote, ...range, body });
const onBlock = (pageId, body, blockId = "b-2") => ({ pageId, blockId, quote: "Risks: the vendor may slip.", anchorStart: null, anchorEnd: null, body });

// What the queue consumer would write for the comment events queued so far.
async function deliverQueued() {
  const events = queued.splice(0).filter((payload) => payload.kind === "page_comment");
  const planned = [];
  for (const event of events) planned.push(...await planNotificationDeliveries(event));
  for (const delivery of planned) await deliverNotification(delivery);
  return planned;
}

const unread = (userId, pageId) => prisma.notification.findMany({ where: { recipientUserId: userId, pageId, readAt: null }, orderBy: { createdAt: "asc" } });
const pageItems = async (userId, pageId) => (await api(userId).home.needsYou({ all: true })).items.filter((item) => item.pageId === pageId);

after(async () => {
  setLiveDriverForTests(undefined);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

// ---------------------------------------------------------------------------
// Lifecycle (FR-34 to FR-36)
// ---------------------------------------------------------------------------

test("a thread: created on a range or a block, replied to, edited, resolved, reopened, and gone with its last comment", async () => {
  const t = await team();
  const doc = await page(t, t.ada);
  const sam = api(t.sam.id);

  const first = await withLiveChanges(() => sam.pageComment.create(onRange(doc.id, "Is Friday **firm**?", "  ship on Friday  ")));
  assert.equal(first.quote, "ship on Friday");
  assert.equal(first.anchorStart, range.anchorStart);
  assert.equal(first.anchorEnd, range.anchorEnd);
  assert.equal(first.createdBy.label, "Sam Okoro");
  assert.deepEqual(first.comments.map((comment) => comment.body), ["Is Friday **firm**?"]);
  assert.deepEqual(first.comments[0].can, { edit: true, delete: true });
  assert.deepEqual(first.can, { reply: true, resolve: true });
  // Every change tells the page's readers (FR-72): page.comments with g.
  assert.ok(published().some((notice) => notice.k === "page.comments" && notice.g === doc.id && notice.channel === `ws:${t.ws.id}`));

  const block = await api(t.ada.id).pageComment.create(onBlock(doc.id, "Who watches the vendor?"));
  assert.equal(block.anchorStart, null);
  assert.equal(block.blockId, "b-2");

  // Readers see both, oldest first; the panel orders them by the text.
  const listed = await api(t.owner.id).pageComment.list({ pageId: doc.id });
  assert.deepEqual(listed.map((thread) => thread.id), [first.id, block.id]);
  // The workspace owner is a manager: deletes any comment, edits none of others'.
  assert.deepEqual(listed[0].comments[0].can, { edit: false, delete: true });
  // Ada edits this Workspace page, so she resolves Sam's thread, but his comment stays his.
  const adaView = (await api(t.ada.id).pageComment.list({ pageId: doc.id }))[0];
  assert.deepEqual(adaView.comments[0].can, { edit: false, delete: false });
  assert.equal(adaView.can.resolve, true);
  assert.deepEqual(await sam.pageComment.counts({ pageId: doc.id }), { open: 2, resolved: 0 });

  // Replies and edits (FR-35).
  const replied = await api(t.ada.id).pageComment.reply({ threadId: first.id, body: "Yes, unless review slips." });
  assert.equal(replied.comments.length, 2);
  const edited = await sam.pageComment.edit({ commentId: first.comments[0].id, body: "Is Friday firm?" });
  assert.equal(edited.comments[0].body, "Is Friday firm?");
  assert.ok(edited.comments[0].editedAt);
  // The same text is no edit.
  const same = await api(t.ada.id).pageComment.edit({ commentId: replied.comments[1].id, body: "Yes, unless review slips." });
  assert.equal(same.comments[1].editedAt, null);

  // Resolve and reopen (FR-36); repeating changes nothing.
  sent.length = 0;
  const resolved = await withLiveChanges(() => sam.pageComment.resolve({ threadId: first.id }));
  assert.ok(resolved.resolvedAt);
  assert.equal(resolved.resolvedByLabel, "Sam Okoro");
  assert.ok(published().some((notice) => notice.k === "page.comments" && notice.g === doc.id));
  assert.equal((await sam.pageComment.resolve({ threadId: first.id })).resolvedAt.getTime(), resolved.resolvedAt.getTime());
  assert.deepEqual(await sam.pageComment.counts({ pageId: doc.id }), { open: 1, resolved: 1 });
  assert.deepEqual((await sam.pageComment.list({ pageId: doc.id, status: "resolved" })).map((thread) => thread.id), [first.id]);
  assert.deepEqual((await sam.pageComment.list({ pageId: doc.id })).map((thread) => thread.id), [block.id]);
  // Readers reply to resolved threads too.
  await sam.pageComment.reply({ threadId: first.id, body: "Noted." });
  const reopened = await api(t.ada.id).pageComment.reopen({ threadId: first.id });
  assert.equal(reopened.resolvedAt, null);
  assert.equal(reopened.resolvedByLabel, null);

  // Deleting shows "This comment was deleted."; the last one takes the thread.
  await sam.pageComment.delete({ commentId: first.comments[0].id });
  const afterDelete = (await sam.pageComment.list({ pageId: doc.id })).find((thread) => thread.id === first.id);
  assert.equal(afterDelete.comments[0].body, "");
  assert.ok(afterDelete.comments[0].deletedAt);
  assert.deepEqual(afterDelete.comments[0].can, { edit: false, delete: false });
  assert.deepEqual(await sam.pageComment.delete({ commentId: first.comments[0].id }), { ok: true });
  await api(t.ada.id).pageComment.delete({ commentId: block.comments[0].id });
  assert.equal(await prisma.pageCommentThread.count({ where: { id: block.id } }), 0);
  assert.deepEqual((await sam.pageComment.list({ pageId: doc.id })).map((thread) => thread.id), [first.id]);
  await expectCode(sam.pageComment.reply({ threadId: block.id, body: "Too late" }), "NOT_FOUND");
  await expectCode(sam.pageComment.edit({ commentId: first.comments[0].id, body: "Back" }), "NOT_FOUND");
});

test("inputs: a range needs both ends and text, a block comment needs its block", async () => {
  const t = await team();
  const doc = await page(t, t.ada);
  const sam = api(t.sam.id);
  await expectCode(sam.pageComment.create({ ...onRange(doc.id, "Hi"), anchorEnd: null }), "BAD_REQUEST", /both ends/);
  await expectCode(sam.pageComment.create({ ...onRange(doc.id, "Hi"), quote: "   " }), "BAD_REQUEST", /Select some text/);
  await expectCode(sam.pageComment.create({ ...onBlock(doc.id, "Hi"), blockId: null }), "BAD_REQUEST", /Choose text or a block/);
  await expectCode(sam.pageComment.create(onRange(doc.id, "   ")), "BAD_REQUEST");
  await expectCode(sam.pageComment.create(onRange(doc.id, "x".repeat(4001))), "BAD_REQUEST");
  await expectCode(sam.pageComment.create({ ...onRange(doc.id, "Hi"), anchorStart: "not base64!" }), "BAD_REQUEST");
  // A long quote is kept to 300 characters.
  const long = await sam.pageComment.create(onRange(doc.id, "Long", "q".repeat(300)));
  assert.equal(long.quote.length, 300);
});

// ---------------------------------------------------------------------------
// Permissions (FRD Permissions, NFR-7)
// ---------------------------------------------------------------------------

test("permissions: readers of Locked pages comment; resolving, editing and deleting follow the table", async () => {
  const t = await team();
  const locked = await page(t, t.ada, { access: "LOCKED", title: "Policy" });
  const sam = api(t.sam.id);
  const ada = api(t.ada.id);

  // Sam only reads the Locked page, and still comments (FR-34).
  const samThread = await sam.pageComment.create(onRange(locked.id, "Should this cover contractors?"));
  const adaThread = await ada.pageComment.create(onBlock(locked.id, "Second pass due Monday."));
  // A reader resolves only threads they started; the owner (an editor) resolves any.
  const samSees = await sam.pageComment.list({ pageId: locked.id });
  assert.deepEqual(samSees.map((thread) => [thread.id, thread.can.resolve]), [[samThread.id, true], [adaThread.id, false]]);
  await expectCode(sam.pageComment.resolve({ threadId: adaThread.id }), "FORBIDDEN", /creator or the page's editors/);
  await expectCode(sam.pageComment.reopen({ threadId: adaThread.id }), "FORBIDDEN");
  await sam.pageComment.resolve({ threadId: samThread.id });
  await ada.pageComment.reopen({ threadId: samThread.id });
  // A manager edits Locked pages, so resolves any thread too.
  await api(t.admin.id).pageComment.resolve({ threadId: samThread.id });

  // Own comments only; a manager deletes any on pages they can read.
  await expectCode(ada.pageComment.edit({ commentId: samThread.comments[0].id, body: "Changed" }), "FORBIDDEN", /your own comments/);
  await expectCode(ada.pageComment.delete({ commentId: samThread.comments[0].id }), "FORBIDDEN", /your own comments/);
  await expectCode(api(t.admin.id).pageComment.edit({ commentId: samThread.comments[0].id, body: "Changed" }), "FORBIDDEN");
  assert.deepEqual((await api(t.admin.id).pageComment.list({ pageId: locked.id, status: "resolved" }))[0].comments[0].can, { edit: false, delete: true });
  await api(t.admin.id).pageComment.delete({ commentId: samThread.comments[0].id });
  assert.equal(await prisma.pageCommentThread.count({ where: { id: samThread.id } }), 0);

  // Outsiders: NOT_FOUND, on every path.
  const outsider = api(t.outsider.id);
  await expectCode(outsider.pageComment.list({ pageId: locked.id }), "NOT_FOUND");
  await expectCode(outsider.pageComment.counts({ pageId: locked.id }), "NOT_FOUND");
  await expectCode(outsider.pageComment.create(onRange(locked.id, "Hello")), "NOT_FOUND");
  await expectCode(outsider.pageComment.reply({ threadId: adaThread.id, body: "Hello" }), "NOT_FOUND");
  await expectCode(outsider.pageComment.resolve({ threadId: adaThread.id }), "NOT_FOUND");
  await expectCode(outsider.pageComment.edit({ commentId: adaThread.comments[0].id, body: "Hello" }), "NOT_FOUND");
  await expectCode(outsider.pageComment.delete({ commentId: adaThread.comments[0].id }), "NOT_FOUND");

  // The trash: threads stay readable, nobody writes.
  await prisma.page.update({ where: { id: locked.id }, data: { archivedAt: new Date(), archivedById: t.ada.id, archiveRootId: locked.id } });
  await expectCode(ada.pageComment.create(onRange(locked.id, "Hello")), "FORBIDDEN", /trash/);
  await expectCode(ada.pageComment.reply({ threadId: adaThread.id, body: "Hello" }), "FORBIDDEN", /trash/);
  await expectCode(ada.pageComment.resolve({ threadId: adaThread.id }), "FORBIDDEN", /trash/);
  const trashed = await ada.pageComment.list({ pageId: locked.id });
  assert.deepEqual(trashed[0].can, { reply: false, resolve: false });
  assert.deepEqual(trashed[0].comments[0].can, { edit: false, delete: false });
});

test("private pages: only the creator comments, and the notices reach only them", async () => {
  const t = await team();
  const mine = await page(t, t.ada, { access: "PRIVATE", title: "Salary review" });
  const ada = api(t.ada.id);
  const thread = await withLiveChanges(() => ada.pageComment.create(onRange(mine.id, `@${t.sam.username} later`)));
  assert.deepEqual(published().filter((notice) => notice.g === mine.id).map((notice) => [notice.channel, notice.s]), [[`user:${t.ada.id}`, "p"]]);
  assert.ok(published().every((notice) => !notice.channel.startsWith("ws:") || notice.g !== mine.id));
  // Nobody else hears about it (NFR-2): no event is even queued.
  assert.equal(queued.length, 0);
  for (const other of [t.sam, t.owner, t.admin]) {
    await expectCode(api(other.id).pageComment.list({ pageId: mine.id }), "NOT_FOUND");
    await expectCode(api(other.id).pageComment.reply({ threadId: thread.id, body: "Hi" }), "NOT_FOUND");
    await expectCode(api(other.id).pageComment.delete({ commentId: thread.comments[0].id }), "NOT_FOUND");
  }
});

// ---------------------------------------------------------------------------
// Notifications (FR-38) and Needs you
// ---------------------------------------------------------------------------

test("notifications: the owner and earlier participants once per thread until read, mentions for readers, never the author", async () => {
  const t = await team();
  const doc = await page(t, t.ada, { title: "Launch plan" });
  const sam = api(t.sam.id);

  // Sam comments and mentions the admin: Ada (owner) gets PAGE_COMMENT, the admin PAGE_MENTION.
  const thread = await sam.pageComment.create(onRange(doc.id, `Can @${t.admin.username} confirm the vendor?`));
  let planned = await deliverQueued();
  const pairs = (items) => items.map((item) => `${item.recipientUserId}:${item.type}`).sort();
  assert.deepEqual(pairs(planned), [`${t.ada.id}:PAGE_COMMENT`, `${t.admin.id}:PAGE_MENTION`].sort());
  const toAda = planned.find((item) => item.recipientUserId === t.ada.id);
  assert.equal(toAda.dedupeKey, `page-comment:${thread.id}:${t.ada.id}:0`);
  assert.equal(toAda.message, "Sam Okoro commented on Launch plan.");
  assert.equal(toAda.pageId, doc.id);
  assert.deepEqual(toAda.metadata, { pageId: doc.id, threadId: thread.id, commentId: thread.comments[0].id, blockId: "b-1" });
  assert.equal(planned.find((item) => item.recipientUserId === t.admin.id).message, "Sam Okoro mentioned you in a comment on Launch plan.");

  // The owner replies: Sam (a participant) hears; the author never does.
  await api(t.ada.id).pageComment.reply({ threadId: thread.id, body: "Checking." });
  planned = await deliverQueued();
  assert.deepEqual(pairs(planned), [`${t.sam.id}:PAGE_COMMENT`]);
  assert.equal(planned[0].message, "Ada Lovelace replied to a comment on Launch plan.");
  // Replying read Ada's own notification for the thread.
  assert.equal((await unread(t.ada.id, doc.id)).length, 0);

  // Sam replies twice: Ada hears once until she reads it.
  await sam.pageComment.reply({ threadId: thread.id, body: "Thanks." });
  await deliverQueued();
  await sam.pageComment.reply({ threadId: thread.id, body: "Any news?" });
  planned = await deliverQueued();
  assert.deepEqual(planned.filter((item) => item.recipientUserId === t.ada.id), []);
  const adaUnread = await unread(t.ada.id, doc.id);
  assert.equal(adaUnread.length, 1);
  assert.equal(adaUnread[0].dedupeKey, `page-comment:${thread.id}:${t.ada.id}:2`);

  // Once read, the next comment starts a new one (n = the comments she had seen).
  await prisma.notification.update({ where: { id: adaUnread[0].id }, data: { readAt: new Date() } });
  await new Promise((resolve) => setTimeout(resolve, 5));
  await sam.pageComment.reply({ threadId: thread.id, body: "Ping." });
  planned = await deliverQueued();
  assert.deepEqual(planned.map((item) => item.dedupeKey), [`page-comment:${thread.id}:${t.ada.id}:4`]);
  // The same event again (a retried job) adds nothing.
  assert.equal((await unread(t.ada.id, doc.id)).length, 1);

  // A comment deleted before the job runs notifies nobody.
  const gone = await sam.pageComment.create(onRange(doc.id, "Never mind"));
  await sam.pageComment.delete({ commentId: gone.comments[0].id });
  assert.deepEqual(await deliverQueued(), []);
});

test("notifications: never for someone who cannot read the page", async () => {
  const t = await team();
  const locked = await page(t, t.ada, { access: "LOCKED" });
  const ada = api(t.ada.id);
  await ada.pageComment.create(onRange(locked.id, `@${t.sam.username} and @${t.outsider.username}, thoughts?`));
  // The outsider is no member: nothing. Sam reads Locked pages: the mention.
  assert.deepEqual((await deliverQueued()).map((item) => `${item.recipientUserId}:${item.type}`), [`${t.sam.id}:PAGE_MENTION`]);

  // A thread Sam started on a page that later turns private: nobody hears.
  const open = await page(t, t.ada);
  const thread = await api(t.sam.id).pageComment.create(onRange(open.id, "Draft?"));
  queued.length = 0;
  await prisma.page.update({ where: { id: open.id }, data: { access: "PRIVATE" } });
  await ada.pageComment.reply({ threadId: thread.id, body: `@${t.sam.username} moving this.` });
  assert.equal(queued.length, 0);
  // And a planner run on such an event finds no reader either.
  const reply = await prisma.pageComment.findFirst({ where: { threadId: thread.id, authorId: t.ada.id } });
  const event = { kind: "page_comment", requestId: "r", actorUserId: t.ada.id, workspaceId: t.ws.id, pageId: open.id, threadId: thread.id, commentId: reply.id, occurredAt: new Date().toISOString() };
  assert.deepEqual(await planNotificationDeliveries(event), []);
});

test("Needs you: unread page mentions and comments as PAGE_MENTION items, Done marks them read", async () => {
  const t = await team();
  const doc = await page(t, t.ada, { title: "Hiring plan" });
  const thread = await api(t.sam.id).pageComment.create(onRange(doc.id, `@${t.ada.username} can you **review** this?`));
  await deliverQueued();
  // Ada owns the page and is mentioned: the mention is the one item.
  const items = await pageItems(t.ada.id, doc.id);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, "PAGE_MENTION");
  assert.equal(items[0].title, "Hiring plan");
  assert.equal(items[0].actor, "Sam Okoro");
  assert.equal(items[0].excerpt, `@${t.ada.username} can you review this?`);
  assert.equal(items[0].blockId, "b-1");
  assert.equal(items[0].discussionId, null);
  assert.equal(items[0].decisionId, null);

  // Done: home.dismiss accepts PAGE_MENTION and PAGE_COMMENT.
  assert.equal((await api(t.ada.id).home.dismiss({ notificationIds: [items[0].notificationId] })).dismissed, 1);
  assert.equal((await pageItems(t.ada.id, doc.id)).length, 0);

  // A PAGE_COMMENT item, cleared by dismissAll.
  await api(t.sam.id).pageComment.reply({ threadId: thread.id, body: "Bump" });
  await deliverQueued();
  const comment = await pageItems(t.ada.id, doc.id);
  assert.equal(comment.length, 1);
  assert.equal(comment[0].excerpt, "Bump");
  await api(t.ada.id).home.dismissAll();
  assert.equal((await unread(t.ada.id, doc.id)).length, 0);

  // Items about a page in the trash, or a deleted comment, drop out.
  await api(t.sam.id).pageComment.reply({ threadId: thread.id, body: "Again" });
  await deliverQueued();
  assert.equal((await pageItems(t.ada.id, doc.id)).length, 1);
  const again = await prisma.pageComment.findFirst({ where: { threadId: thread.id, body: "Again" } });
  await api(t.sam.id).pageComment.delete({ commentId: again.id });
  assert.equal((await pageItems(t.ada.id, doc.id)).length, 0);
  // Deleting it settled its notification, so the next comment notifies again.
  await api(t.sam.id).pageComment.reply({ threadId: thread.id, body: "Once more" });
  await deliverQueued();
  assert.deepEqual((await pageItems(t.ada.id, doc.id)).map((item) => item.excerpt), ["Once more"]);
  await prisma.page.update({ where: { id: doc.id }, data: { archivedAt: new Date(), archivedById: t.ada.id, archiveRootId: doc.id } });
  assert.equal((await pageItems(t.ada.id, doc.id)).length, 0);
});
