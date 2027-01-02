import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Knowledge, row 3: the editor's server side (H4 TDD, test plan; FRD FR-17,
// FR-18, FR-19, NFR-2, NFR-7) against a real database: the [[ picker
// (pageLink.pickTargets) lists only what the member can read; a new mention
// notifies once per block, only members who can read the page and never for
// private pages (planPageMentions, through derive); images and files are
// claimed by a page, listed for its readers and downloaded only by them.
// (The TDD puts the mention cases in page.integration.test.mjs, which row 2
// fills at the same time; they live here so the two rows never collide.)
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
const Y = jiti("yjs");
const { appRouter } = jiti("./root.ts");
const { prisma } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { derivePage, setDeriveSchedulerForTests } = jiti("../pages/derive.ts");
const { planPageMentions } = jiti("../services/page-notifications/mentions.ts");
const { planNotificationDeliveries } = jiti("../services/notification.service.ts");
const { attachmentService } = jiti("../services/files/attachment.service.ts");
const { createMemoryStorage, setStorageForTests } = jiti("../services/files/storage.ts");
const { jsonToYXml, pageFragment } = jiti("../../lib/pages/schema/index.ts");
const { fromBase64, toBase64 } = jiti("../../lib/pages/base64.ts");

setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
const queued = [];
notificationQueue.add = async (_name, payload, options) => { queued.push(payload); return { id: options.jobId }; };
setLiveDriverForTests({ name: "local", publish: async () => undefined, revokeUser: async () => undefined, publishDoc: async () => undefined });
setDeriveSchedulerForTests(() => undefined);

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3]);
let storage;
beforeEach(() => {
  queued.length = 0;
  storage = createMemoryStorage();
  setStorageForTests(storage);
});

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `ed-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `ed_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team() {
  const [owner, ada, sam, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Editor", slug: `ed-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  return { ws, owner, ada, sam, outsider };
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

async function expectCode(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    return true;
  });
}

const text = (value) => ({ type: "text", text: value });
const mention = (person) => ({ type: "mention", attrs: { id: person.id, label: person.name } });
const paragraph = (blockId, ...content) => ({ type: "paragraph", attrs: { blockId }, content });

// Writes blocks the way the editor does: a Yjs update pushed by an editor.
async function write(person, pageId, ...blocks) {
  const session = await api(person.id).pageDoc.session({ pageId });
  const doc = new Y.Doc();
  Y.applyUpdate(doc, fromBase64(session.state), "remote");
  const before = Y.encodeStateVector(doc);
  const fragment = pageFragment(doc);
  doc.transact(() => fragment.insert(fragment.length, blocks.map(jsonToYXml)));
  return api(person.id).pageDoc.push({ pageId, update: toBase64(Y.encodeStateAsUpdate(doc, before)), nonce: `n${suffix()}`, relay: false });
}

const mentionEvents = () => queued.filter((item) => item.kind === "page_mentions");

after(async () => {
  setLiveDriverForTests(undefined);
  setDeriveSchedulerForTests(null);
  setStorageForTests(undefined);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

// ---------------------------------------------------------------------------
// The [[ picker (FR-18)
// ---------------------------------------------------------------------------

test("the [[ picker lists readable pages, decisions and discussions, title matches first", async () => {
  const t = await team();
  const current = await page(t, t.ada, { title: "Launch notes" });
  const parent = await page(t, t.ada, { title: "Handbook" });
  const child = await page(t, t.sam, { title: "Launch checklist", parentId: parent.id });
  const later = await page(t, t.sam, { title: "Post-launch review", lastEditedAt: new Date() });
  const mine = await page(t, t.ada, { title: "Launch private draft", access: "PRIVATE" });
  const theirs = await page(t, t.sam, { title: "Launch secret plan", access: "PRIVATE" });
  const trashed = await page(t, t.sam, { title: "Launch old plan", archivedAt: new Date() });
  const template = await page(t, t.sam, { title: "Launch template", isTemplate: true });
  const decision = await prisma.decision.create({ data: { workspaceId: t.ws.id, createdById: t.sam.id, createdByLabel: t.sam.name, question: "Launch on Friday?", sourceDiscussionTitle: "Launch", idempotencyKey: suffix() } });
  const deleted = await prisma.decision.create({ data: { workspaceId: t.ws.id, createdById: t.sam.id, createdByLabel: t.sam.name, question: "Launch in March?", sourceDiscussionTitle: "Launch", idempotencyKey: suffix(), deletedAt: new Date() } });
  const discussion = await prisma.discussion.create({ data: { workspaceId: t.ws.id, authorId: t.sam.id, title: "Launch timing", body: "When?" } });

  const results = await api(t.ada.id).pageLink.pickTargets({ workspaceId: t.ws.id, query: "launch", pageId: current.id });
  const pageIds = results.filter((item) => item.kind === "page").map((item) => item.id);
  assert.deepEqual(new Set(pageIds), new Set([child.id, mine.id, later.id]));
  for (const hidden of [current.id, theirs.id, trashed.id, template.id]) assert.equal(pageIds.includes(hidden), false);
  // Title prefix matches come before matches inside the title.
  assert.equal(pageIds.indexOf(later.id), pageIds.length - 1);
  assert.deepEqual(results.find((item) => item.id === child.id), { kind: "page", id: child.id, title: "Launch checklist", icon: null, hint: "Handbook" });
  assert.equal(results.find((item) => item.id === mine.id).hint, "Private");
  assert.deepEqual(results.filter((item) => item.kind === "decision").map((item) => [item.id, item.hint]), [[decision.id, "Proposed"]]);
  assert.equal(results.some((item) => item.id === deleted.id), false);
  assert.deepEqual(results.filter((item) => item.kind === "discussion").map((item) => item.id), [discussion.id]);
  // Pages, then decisions, then discussions.
  assert.deepEqual([...new Set(results.map((item) => item.kind))], ["page", "decision", "discussion"]);

  // Kinds narrow it; LIKE wildcards are literal; an empty query lists recent pages.
  assert.deepEqual((await api(t.ada.id).pageLink.pickTargets({ workspaceId: t.ws.id, query: "launch", kinds: ["discussion"] })).map((item) => item.id), [discussion.id]);
  assert.deepEqual(await api(t.ada.id).pageLink.pickTargets({ workspaceId: t.ws.id, query: "%", kinds: ["page"] }), []);
  const recent = await api(t.ada.id).pageLink.pickTargets({ workspaceId: t.ws.id, kinds: ["page"], take: 2 });
  assert.equal(recent.length, 2);
  assert.equal(recent[0].id, later.id);

  // Someone else's private page never shows, even by exact title; outsiders get nothing.
  assert.equal((await api(t.sam.id).pageLink.pickTargets({ workspaceId: t.ws.id, query: "Launch private draft" })).length, 0);
  await expectCode(api(t.outsider.id).pageLink.pickTargets({ workspaceId: t.ws.id, query: "launch" }), "NOT_FOUND");
});

// ---------------------------------------------------------------------------
// Mentions (FR-17)
// ---------------------------------------------------------------------------

test("a new mention notifies a reader once per block, never the author, an outsider or anyone on a private page", async () => {
  const t = await team();
  const doc = await page(t, t.ada, { title: "Rollout" });
  await write(t.ada, doc.id,
    paragraph("bm1", text("Ask "), mention(t.sam), text(" and "), mention(t.outsider), text(" and "), mention(t.ada)),
    paragraph("bm2", text("Again "), mention(t.sam)));
  await derivePage(doc.id, { force: true });
  const [event] = mentionEvents();
  assert.ok(event, "derive plans a page_mentions event");
  assert.equal(event.actorUserId, t.ada.id);

  const deliveries = await planPageMentions(event);
  assert.deepEqual(deliveries.map((item) => [item.recipientUserId, item.metadata.blockId]).sort(), [[t.sam.id, "bm1"], [t.sam.id, "bm2"]]);
  const first = deliveries.find((item) => item.metadata.blockId === "bm1");
  assert.equal(first.type, "PAGE_MENTION");
  assert.equal(first.pageId, doc.id);
  assert.equal(first.dedupeKey, `page-mention:${doc.id}:bm1:${t.sam.id}`);
  assert.equal(first.message, "Ada Lovelace mentioned you in Rollout.");
  // Through the planner list, as the queue consumer runs it.
  assert.equal((await planNotificationDeliveries(event)).length, 2);

  // Saving again without new mentions plans nothing more.
  queued.length = 0;
  await write(t.ada, doc.id, paragraph("bm3", text("No mentions here")));
  await derivePage(doc.id, { force: true });
  assert.equal(mentionEvents().length, 0);

  // A Locked page is readable by every member: Sam still hears.
  const locked = await page(t, t.ada, { title: "Locked", access: "LOCKED" });
  await write(t.ada, locked.id, paragraph("bl1", mention(t.sam)));
  await derivePage(locked.id, { force: true });
  assert.equal((await planPageMentions(mentionEvents().at(-1))).length, 1);

  // A private page, or one in the trash, notifies nobody.
  const secret = await page(t, t.ada, { title: "Secret", access: "PRIVATE" });
  await write(t.ada, secret.id, paragraph("bs1", mention(t.sam)));
  await derivePage(secret.id, { force: true });
  const privateEvent = mentionEvents().at(-1);
  assert.equal(privateEvent.pageId, secret.id);
  assert.deepEqual(await planPageMentions(privateEvent), []);
  await prisma.page.update({ where: { id: doc.id }, data: { archivedAt: new Date() } });
  assert.deepEqual(await planPageMentions(event), []);
});

// ---------------------------------------------------------------------------
// Images and files (FR-19)
// ---------------------------------------------------------------------------

async function upload(member, ws, fileName, body = PNG) {
  const result = await api(member.id).attachment.createUpload({ workspaceId: ws.id, fileName, size: body.byteLength });
  const row = await prisma.attachment.findUniqueOrThrow({ where: { id: result.attachmentId } });
  storage.put(row.key, body, row.contentType);
  return result.attachmentId;
}

test("a page claims its uploads, lists them for readers, and only readers download them", async () => {
  const t = await team();
  const doc = await page(t, t.ada, { title: "Design" });
  const imageId = await upload(t.ada, t.ws, "mock.png");
  const attached = await api(t.ada.id).attachment.attachToPage({ pageId: doc.id, attachmentId: imageId });
  assert.deepEqual(attached, { id: imageId, fileName: "mock.png", contentType: "image/png", size: PNG.byteLength });
  const row = await prisma.attachment.findUniqueOrThrow({ where: { id: imageId } });
  assert.equal(row.status, "ATTACHED");
  assert.equal(row.pageId, doc.id);
  const fileId = await upload(t.ada, t.ws, "notes.txt", new TextEncoder().encode("hello"));
  await api(t.ada.id).attachment.attachToPage({ pageId: doc.id, attachmentId: fileId });
  assert.deepEqual((await api(t.sam.id).attachment.forPage({ pageId: doc.id })).map((item) => item.id), [imageId, fileId]);
  // An upload is claimed once, and only by its uploader.
  await expectCode(api(t.ada.id).attachment.attachToPage({ pageId: doc.id, attachmentId: imageId }), "BAD_REQUEST");
  const samsUpload = await upload(t.sam, t.ws, "sam.png");
  await expectCode(api(t.ada.id).attachment.attachToPage({ pageId: doc.id, attachmentId: samsUpload }), "BAD_REQUEST");
  assert.match(await attachmentService.downloadUrl(t.sam.id, imageId), /^memory:\/\/download\//);

  // Readers of a Locked page see its files but can't add any; outsiders see nothing.
  const locked = await page(t, t.ada, { title: "Locked", access: "LOCKED" });
  const lockedUpload = await upload(t.sam, t.ws, "try.png");
  await expectCode(api(t.sam.id).attachment.attachToPage({ pageId: locked.id, attachmentId: lockedUpload }), "FORBIDDEN");
  await expectCode(api(t.outsider.id).attachment.forPage({ pageId: doc.id }), "NOT_FOUND");
  await expectCode(attachmentService.downloadUrl(t.outsider.id, imageId), "NOT_FOUND");

  // A private page's files are its creator's alone.
  const secret = await page(t, t.ada, { title: "Secret", access: "PRIVATE" });
  const secretId = await upload(t.ada, t.ws, "secret.png");
  await api(t.ada.id).attachment.attachToPage({ pageId: secret.id, attachmentId: secretId });
  assert.match(await attachmentService.downloadUrl(t.ada.id, secretId), /^memory:\/\//);
  await expectCode(attachmentService.downloadUrl(t.sam.id, secretId), "NOT_FOUND");
  await expectCode(api(t.sam.id).attachment.forPage({ pageId: secret.id }), "NOT_FOUND");

  // Purging the page removes its files (and queues their storage objects).
  await prisma.page.delete({ where: { id: doc.id } });
  assert.equal(await prisma.attachment.count({ where: { id: { in: [imageId, fileId] } } }), 0);
  assert.ok(await prisma.deletedFile.findUnique({ where: { key: row.key } }));
});
