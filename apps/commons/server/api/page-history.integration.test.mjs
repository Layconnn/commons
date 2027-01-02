import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// History, row 7 (H4 TDD, test plan; FRD F10, FR-39 to FR-43, FR-70, NFR-2,
// NFR-12) against a real database: automatic versions at 10 minutes and at
// session end with their authors, the list newest first, named versions
// (editors only, an activity event outside private pages, notices scoped to
// the page's audience), a version's content and the comparison by block id,
// restore (a "Before restore" version first, the content through the store
// and the relay to open copies, then the restorer's version), and thinning.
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
const { withLiveChanges } = jiti("../live/publish.ts");
const { editPageDoc, loadDoc } = jiti("../pages/doc-store.ts");
const { replaceContent } = jiti("../pages/doc-edit.ts");
const { derivePage, setDeriveSchedulerForTests } = jiti("../pages/derive.ts");
const { runKnowledgeSweep } = jiti("../pages/sweep.ts");
const { thinVersions } = jiti("../pages/sweep-steps/thin-versions.ts");
const { compressState, decompressState } = jiti("../pages/versions.ts");
const { docToJson, jsonToYXml, pageFragment } = jiti("../../lib/pages/schema/index.ts");
const { fromBase64, toBase64 } = jiti("../../lib/pages/base64.ts");

// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
notificationQueue.add = async (_name, _payload, options) => ({ id: options.jobId });

// Notices and page channel messages, as the live driver would send them.
const sent = [];
const docMessages = [];
setLiveDriverForTests({
  name: "local",
  publish: async (batches) => { sent.push(...batches); },
  revokeUser: async () => undefined,
  publishDoc: async (channel, name, data) => { docMessages.push({ channel, name, message: JSON.parse(data) }); },
});
// Derives scheduled after changes are collected, not run.
const scheduled = [];
setDeriveSchedulerForTests((pageId) => { scheduled.push(pageId); });
beforeEach(() => { sent.length = 0; docMessages.length = 0; scheduled.length = 0; });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `hist-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `hi_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team() {
  const [owner, admin, ada, sam, outsider] = await Promise.all(["Olu Owner", "Ade Admin", "Ada Lovelace", "Sam Okoro", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "History", slug: `hi-${suffix().slice(0, 20)}` });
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
      workspaceId: t.ws.id, position: String(positionCounter), title: extra.title ?? "Launch plan", createdById: creator.id, createdByLabel: creator.name,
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

const text = (value) => ({ type: "text", text: value });
const paragraph = (blockId, value) => ({ type: "paragraph", attrs: { blockId }, content: [text(value)] });
const docJson = (...content) => ({ type: "doc", content });

// A browser's copy of a page: the session's state, and the updates it makes.
async function openCopy(userId, pageId) {
  const session = await api(userId).pageDoc.session({ pageId });
  const doc = new Y.Doc();
  Y.applyUpdate(doc, fromBase64(session.state), "remote");
  const pending = [];
  doc.on("update", (update, origin) => { if (origin !== "remote") pending.push(update); });
  return {
    doc, seq: session.seq,
    append(...blocks) {
      const fragment = pageFragment(doc);
      doc.transact(() => fragment.insert(fragment.length, blocks.map(jsonToYXml)));
    },
    async push() {
      const update = toBase64(Y.mergeUpdates(pending.splice(0)));
      const result = await api(userId).pageDoc.push({ pageId, update, nonce: `n${suffix()}` });
      this.seq = result.seq;
      return result;
    },
    async catchUp() {
      const result = await api(userId).pageDoc.pull({ pageId, after: this.seq });
      if (result.kind === "reset") Y.applyUpdate(doc, fromBase64(result.state), "remote");
      else for (const item of result.updates) Y.applyUpdate(doc, fromBase64(item.update), "remote");
      this.seq = result.seq;
    },
    json: () => docToJson(doc),
  };
}

const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
const currentJson = async (pageId) => docToJson((await loadDoc(prisma, pageId)).doc);
const versionJson = (row) => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, decompressState(row.state));
  return docToJson(doc);
};
const emptyState = () => compressState(Y.encodeStateAsUpdate(new Y.Doc()));

after(async () => {
  setLiveDriverForTests(undefined);
  setDeriveSchedulerForTests(null);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("automatic versions at 10 minutes and at session end, listed newest first with their authors (FR-39)", async () => {
  const t = await team();
  const doc = await page(t, t.ada);
  const ada = await openCopy(t.ada.id, doc.id);
  const sam = await openCopy(t.sam.id, doc.id);
  ada.append(paragraph("p1", "One"));
  await ada.push();
  sam.append(paragraph("p2", "Two"));
  await sam.push();

  // Derive keeps an AUTO version once 10 minutes have passed with changes.
  const derived = await withLiveChanges(() => derivePage(doc.id, { now: new Date(Date.now() + 11 * MINUTE) }));
  assert.ok(derived.versionId);
  assert.ok(published().some((notice) => notice.k === "page.versions" && notice.g === doc.id && notice.channel === `ws:${t.ws.id}`));

  // The editing session ends: the sweep keeps the version of what came since.
  await ada.catchUp();
  ada.append(paragraph("p3", "Three"));
  await ada.push();
  // Idle for 3 minutes, 5 since the last version: no 10-minute version, a session-end one.
  await prisma.page.update({ where: { id: doc.id }, data: { lastVersionAt: new Date(Date.now() - 5 * MINUTE), lastEditedAt: new Date(Date.now() - 3 * MINUTE) } });
  const report = await withLiveChanges(() => runKnowledgeSweep(new Date(), Date.now() + 30_000));
  assert.ok(report.versions >= 1);

  const list = await api(t.sam.id).pageHistory.list({ pageId: doc.id });
  assert.equal(list.nextCursor, null);
  assert.deepEqual(list.items.map((item) => [item.kind, item.editors]), [["AUTO", ["Ada Lovelace"]], ["AUTO", ["Ada Lovelace", "Sam Okoro"]]]);
  assert.equal(list.items[1].id, derived.versionId);
  assert.equal(list.items[0].createdByLabel, "Commons");
  assert.equal(list.items[0].title, "Launch plan");

  // A cursor pages through them.
  const first = await api(t.sam.id).pageHistory.list({ pageId: doc.id, take: 1 });
  assert.equal(first.items.length, 1);
  assert.equal(first.nextCursor, first.items[0].id);
  const second = await api(t.sam.id).pageHistory.list({ pageId: doc.id, take: 1, cursor: first.nextCursor });
  assert.deepEqual(second.items.map((item) => item.id), [derived.versionId]);
  assert.equal(second.nextCursor, null);

  // Someone outside the workspace learns nothing.
  await expectCode(api(t.outsider.id).pageHistory.list({ pageId: doc.id }), "NOT_FOUND");
  await expectCode(api(t.outsider.id).pageHistory.get({ pageId: doc.id, versionId: derived.versionId }), "NOT_FOUND");
});

test("named versions: editors only, an activity event outside private pages, notices for the page's audience (FR-40, FR-70, NFR-2)", async () => {
  const t = await team();
  const doc = await page(t, t.ada);
  const sam = await openCopy(t.sam.id, doc.id);
  sam.append(paragraph("p1", "Draft"));
  await sam.push();

  const named = await withLiveChanges(() => api(t.sam.id).pageHistory.name({ pageId: doc.id, name: "  Sent for review " }));
  assert.equal(named.kind, "NAMED");
  assert.equal(named.name, "Sent for review");
  assert.equal(named.createdByLabel, "Sam Okoro");
  assert.deepEqual(named.editors, ["Sam Okoro"]);
  const stored = await prisma.pageVersion.findUniqueOrThrow({ where: { id: named.id } });
  assert.deepEqual(versionJson(stored), await currentJson(doc.id));
  // Its authors are in the version now, not pending for the next one.
  assert.deepEqual((await prisma.page.findUniqueOrThrow({ where: { id: doc.id } })).pendingEditorIds, []);
  const event = await prisma.activityEvent.findFirst({ where: { subjectId: doc.id, kind: "PAGE_VERSION_NAMED" } });
  assert.equal(event.actorUserId, t.sam.id);
  assert.deepEqual(event.summary, { title: "Launch plan", name: "Sent for review" });
  assert.ok(published().some((notice) => notice.k === "page.versions" && notice.g === doc.id && notice.channel === `ws:${t.ws.id}`));

  await expectCode(api(t.sam.id).pageHistory.name({ pageId: doc.id, name: "   " }), "BAD_REQUEST");
  await expectCode(api(t.sam.id).pageHistory.name({ pageId: doc.id, name: "x".repeat(81) }), "BAD_REQUEST");

  // A Locked page: readers see its history but cannot name a version; a manager can.
  const locked = await page(t, t.ada, { access: "LOCKED", title: "Policy" });
  await expectCode(api(t.sam.id).pageHistory.name({ pageId: locked.id, name: "Mine" }), "FORBIDDEN");
  assert.deepEqual((await api(t.sam.id).pageHistory.list({ pageId: locked.id })).items, []);
  await api(t.admin.id).pageHistory.name({ pageId: locked.id, name: "Reviewed" });

  // A private page: no event, and only its creator hears about it.
  const mine = await page(t, t.ada, { access: "PRIVATE", title: "Salary notes" });
  sent.length = 0;
  await withLiveChanges(() => api(t.ada.id).pageHistory.name({ pageId: mine.id, name: "Before the review" }));
  assert.equal(await prisma.activityEvent.count({ where: { subjectId: mine.id } }), 0);
  const notices = published().filter((notice) => notice.g === mine.id);
  assert.ok(notices.length >= 1);
  for (const notice of notices) {
    assert.equal(notice.channel, `user:${t.ada.id}`);
    assert.equal(notice.s, "p");
  }
  assert.ok(!published().some((notice) => notice.channel.startsWith("ws:")));
  await expectCode(api(t.sam.id).pageHistory.list({ pageId: mine.id }), "NOT_FOUND");
  await expectCode(api(t.sam.id).pageHistory.name({ pageId: mine.id, name: "Peek" }), "NOT_FOUND");
});

test("a version's content and its comparison with the current page by block id (FR-41)", async () => {
  const t = await team();
  const doc = await page(t, t.ada);
  const ada = await openCopy(t.ada.id, doc.id);
  ada.append(paragraph("p1", "Ship on Friday"), paragraph("p2", "Old note"));
  await ada.push();
  const named = await api(t.ada.id).pageHistory.name({ pageId: doc.id, name: "First draft" });
  const draft = await currentJson(doc.id);
  await editPageDoc(doc.id, { userId: t.ada.id }, (fragment) => replaceContent(fragment, docJson(paragraph("p1", "Ship on Monday"), paragraph("p3", "New idea"))));

  // Any reader can open it and compare.
  const content = await api(t.sam.id).pageHistory.get({ pageId: doc.id, versionId: named.id });
  assert.equal(content.name, "First draft");
  assert.deepEqual(content.content, draft);

  const diff = await api(t.sam.id).pageHistory.diff({ pageId: doc.id, versionId: named.id });
  assert.equal(diff.versionId, named.id);
  assert.deepEqual(diff.counts, { added: 1, removed: 1, changed: 1 });
  assert.deepEqual(diff.blocks.map((block) => [block.blockId, block.change]), [["p1", "changed"], ["p2", "removed"], ["p3", "added"]]);
  assert.deepEqual(diff.blocks[0].words, [{ type: "same", text: "Ship on " }, { type: "removed", text: "Friday" }, { type: "added", text: "Monday" }]);

  // A version belongs to its page.
  const other = await page(t, t.ada, { title: "Other" });
  await expectCode(api(t.ada.id).pageHistory.get({ pageId: other.id, versionId: named.id }), "NOT_FOUND");
  await expectCode(api(t.ada.id).pageHistory.diff({ pageId: other.id, versionId: named.id }), "NOT_FOUND");
});

test("restore keeps Before restore, reaches open copies and is kept as the restorer's version (FR-42)", async () => {
  const t = await team();
  const doc = await page(t, t.ada);
  const ada = await openCopy(t.ada.id, doc.id);
  ada.append(paragraph("p1", "Original plan"));
  await ada.push();
  const original = await api(t.ada.id).pageHistory.name({ pageId: doc.id, name: "Original" });
  const originalJson = await currentJson(doc.id);

  const sam = await openCopy(t.sam.id, doc.id);
  sam.append(paragraph("p2", "Added later"));
  await sam.push();
  const beforeJson = await currentJson(doc.id);
  await ada.catchUp();
  sent.length = 0; docMessages.length = 0; scheduled.length = 0;

  const result = await withLiveChanges(() => api(t.sam.id).pageHistory.restore({ pageId: doc.id, versionId: original.id }));
  assert.ok(result.seq > sam.seq);

  // The page's content is the version's, for the server and for an open copy.
  assert.deepEqual(await currentJson(doc.id), originalJson);
  const relayed = docMessages.filter((entry) => entry.channel === `doc:${doc.id}` && entry.message.t === "u");
  assert.equal(relayed.length, 1);
  assert.equal(relayed[0].message.seq, result.seq);
  await ada.catchUp();
  assert.deepEqual(ada.json(), originalJson);
  assert.ok(scheduled.includes(doc.id));
  assert.ok(published().some((notice) => notice.k === "page.versions" && notice.g === doc.id && notice.channel === `ws:${t.ws.id}`));

  // Newest first: the restore, the page before it, then the named version.
  const list = await api(t.ada.id).pageHistory.list({ pageId: doc.id });
  assert.deepEqual(list.items.map((item) => item.kind), ["RESTORE", "BEFORE_RESTORE", "NAMED"]);
  const [restored, before] = list.items;
  assert.equal(restored.createdByLabel, "Sam Okoro");
  assert.equal(restored.name, "Original");
  assert.deepEqual(restored.editors, ["Sam Okoro"]);
  assert.equal(before.createdByLabel, "Sam Okoro");
  assert.deepEqual(before.editors, ["Sam Okoro"]);
  assert.deepEqual((await api(t.ada.id).pageHistory.get({ pageId: doc.id, versionId: before.id })).content, beforeJson);
  assert.deepEqual((await api(t.ada.id).pageHistory.get({ pageId: doc.id, versionId: restored.id })).content, originalJson);
  // The update is stored as the restorer's.
  const update = await prisma.pageUpdate.findFirst({ where: { pageId: doc.id, seq: result.seq } });
  assert.equal(update.userId, t.sam.id);

  // Restoring what the page already holds changes nothing and keeps nothing.
  const again = await api(t.ada.id).pageHistory.restore({ pageId: doc.id, versionId: restored.id });
  assert.equal(again.seq, result.seq);
  assert.equal((await api(t.ada.id).pageHistory.list({ pageId: doc.id })).items.length, 3);

  // Readers of a Locked page cannot restore, and nobody restores a page in the trash.
  const locked = await page(t, t.ada, { access: "LOCKED", title: "Policy" });
  const lockedVersion = await api(t.ada.id).pageHistory.name({ pageId: locked.id, name: "v1" });
  await expectCode(api(t.sam.id).pageHistory.restore({ pageId: locked.id, versionId: lockedVersion.id }), "FORBIDDEN");
  await prisma.page.update({ where: { id: doc.id }, data: { archivedAt: new Date(), archivedById: t.ada.id, archiveRootId: doc.id } });
  await expectCode(api(t.ada.id).pageHistory.restore({ pageId: doc.id, versionId: before.id }), "FORBIDDEN", /trash/);
  // Its history stays readable there.
  assert.equal((await api(t.ada.id).pageHistory.list({ pageId: doc.id })).items.length, 3);
});

test("thinning keeps the right versions (FR-43, NFR-12)", async () => {
  const t = await team();
  const doc = await page(t, t.ada);
  const now = new Date();
  const utcDay = (daysAgo, hour) => {
    const day = new Date(now.getTime() - daysAgo * DAY);
    return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hour));
  };
  // A Tuesday and a Wednesday of the same week, about 60 days ago.
  const sixtyAgo = utcDay(60, 9);
  const monday = new Date(sixtyAgo.getTime() - ((sixtyAgo.getUTCDay() + 6) % 7) * DAY);
  const tuesday = new Date(monday.getTime() + DAY);
  const wednesday = new Date(monday.getTime() + 2 * DAY);
  const rows = [
    ["recent-1", "AUTO", new Date(now.getTime() - 60 * MINUTE)],
    ["recent-2", "AUTO", new Date(now.getTime() - 120 * MINUTE)],
    ["day-late", "AUTO", utcDay(3, 15)],
    ["day-mid", "AUTO", utcDay(3, 12)],
    ["day-early", "AUTO", utcDay(3, 9)],
    ["day-named", "NAMED", utcDay(3, 8)],
    ["day-before", "BEFORE_RESTORE", utcDay(3, 7)],
    ["week-late", "AUTO", wednesday],
    ["week-early", "RESTORE", tuesday],
  ];
  const ids = new Map();
  for (const [key, kind, createdAt] of rows) {
    const created = await prisma.pageVersion.create({
      data: { workspaceId: t.ws.id, pageId: doc.id, kind, name: kind === "NAMED" ? "Kept" : null, seq: 0, title: "Launch plan", state: emptyState(), editorIds: [], editorLabels: [], createdByLabel: "Commons", createdAt },
    });
    ids.set(key, created.id);
  }

  const result = await thinVersions(now, Date.now() + 30_000);
  assert.equal(result.done, true);
  assert.ok(result.count >= 3);
  const left = new Set((await prisma.pageVersion.findMany({ where: { pageId: doc.id }, select: { id: true } })).map((row) => row.id));
  const kept = ["recent-1", "recent-2", "day-late", "day-named", "day-before", "week-late"];
  const dropped = ["day-mid", "day-early", "week-early"];
  for (const key of kept) assert.ok(left.has(ids.get(key)), `${key} is kept`);
  for (const key of dropped) assert.ok(!left.has(ids.get(key)), `${key} is thinned`);

  // A second run finds nothing more on this page.
  await thinVersions(now, Date.now() + 30_000);
  assert.equal(await prisma.pageVersion.count({ where: { pageId: doc.id } }), kept.length);

  // The cap: 300 per page, the oldest automatic ones go first, named stay.
  const busy = await page(t, t.ada, { title: "Busy" });
  await prisma.pageVersion.createMany({
    data: Array.from({ length: 302 }, (_, index) => ({
      workspaceId: t.ws.id, pageId: busy.id, kind: "AUTO", seq: index, title: "Busy", state: emptyState(), editorIds: [], editorLabels: [],
      createdByLabel: "Commons", createdAt: new Date(now.getTime() - (index + 1) * MINUTE),
    })),
  });
  const named = await prisma.pageVersion.create({
    data: { workspaceId: t.ws.id, pageId: busy.id, kind: "NAMED", name: "Oldest", seq: 0, title: "Busy", state: emptyState(), editorIds: [], editorLabels: [], createdByLabel: "Ada", createdAt: new Date(now.getTime() - DAY / 2) },
  });
  await thinVersions(now, Date.now() + 30_000);
  const remaining = await prisma.pageVersion.findMany({ where: { pageId: busy.id }, orderBy: { createdAt: "asc" }, select: { id: true, seq: true } });
  assert.equal(remaining.length, 300);
  assert.equal(remaining[0].id, named.id);
  // The automatic versions with seq 299, 300 and 301 were the oldest.
  assert.ok(!remaining.some((row) => row.seq >= 299 && row.id !== named.id));
});
