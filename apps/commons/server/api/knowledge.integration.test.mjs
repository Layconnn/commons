import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Knowledge, row 1 (H4 TDD, test plan; FRD FR-20, FR-21, FR-52, FR-56,
// FR-70 to FR-73, NFR-1, NFR-2, NFR-6, NFR-7, NFR-12) against a real
// database: the migration's CHECKs, the document store (session, push, pull,
// nonce retries, refusals, compaction), derive and its projections, server
// edits, the encrypted relay, decisions from a page, leaving a workspace,
// private pages on every read path, page channels in tokens, the stub
// routers, the sweep, and three editors converging through the real push
// and relay code with delays, reordering and dropped messages.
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
const { liveChannelsFor } = jiti("../live/token.ts");
const { requirePage, readablePageFilter, readablePageWhere } = jiti("../pages/page.access.ts");
const { appendUpdate, editPageDoc, loadDoc, pullUpdates, createDocFromJson } = jiti("../pages/doc-store.ts");
const { insertBlockAfter, setBlockAttrs } = jiti("../pages/doc-edit.ts");
const { derivePage, setDeriveSchedulerForTests } = jiti("../pages/derive.ts");
const { pageKey } = jiti("../pages/relay.ts");
const { runKnowledgeSweep } = jiti("../pages/sweep.ts");
const { docToJson, jsonToYXml, pageFragment, withFreshBlockIds } = jiti("../../lib/pages/schema/index.ts");
const { fromBase64, toBase64 } = jiti("../../lib/pages/base64.ts");
const { open } = jiti("../../lib/pages/crypto.ts");
const { Prisma } = jiti("../../app/generated/prisma/client.ts");

// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
const queued = [];
notificationQueue.add = async (_name, payload, options) => { queued.push(payload); return { id: options.jobId }; };

// Notices and page channel messages, as the live driver would send them.
const sent = [];
const docMessages = [];
setLiveDriverForTests({
  name: "local",
  publish: async (batches) => { sent.push(...batches); },
  revokeUser: async () => undefined,
  publishDoc: async (channel, name, data, options) => { docMessages.push({ channel, name, message: JSON.parse(data), clientId: options?.clientId ?? null }); },
});
// Derives scheduled after pushes are collected, not run: tests derive explicitly.
const scheduled = [];
setDeriveSchedulerForTests((pageId) => { scheduled.push(pageId); });
beforeEach(() => { sent.length = 0; docMessages.length = 0; scheduled.length = 0; queued.length = 0; });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `kn-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `kn_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team() {
  const [owner, admin, ada, sam, outsider] = await Promise.all(["Olu Owner", "Ade Admin", "Ada Lovelace", "Sam Okoro", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Knowledge", slug: `kn-${suffix().slice(0, 20)}` });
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

const text = (value, marks) => ({ type: "text", text: value, ...(marks ? { marks } : {}) });
const paragraph = (blockId, ...content) => ({ type: "paragraph", attrs: { blockId }, content });

// A browser's copy of a page: the session's state, and the updates it makes.
// clientId fixes the copy's Yjs client id (random otherwise), which decides
// the order of concurrent inserts, so a seeded run replays exactly.
async function openCopy(userId, pageId, clientId) {
  const session = await api(userId).pageDoc.session({ pageId });
  const doc = new Y.Doc();
  if (clientId !== undefined) doc.clientID = clientId;
  Y.applyUpdate(doc, fromBase64(session.state), "remote");
  const pending = [];
  doc.on("update", (update, origin) => { if (origin !== "remote") pending.push(update); });
  return {
    session, doc, seq: session.seq, pending,
    take() {
      if (!pending.length) return null;
      const merged = Y.mergeUpdates(pending.splice(0));
      return toBase64(merged);
    },
    // Like the provider: what was sent leaves the queue only once stored.
    async push(relay = true) {
      const count = pending.length;
      if (!count) return null;
      const update = toBase64(Y.mergeUpdates(pending.slice(0, count)));
      const result = await api(userId).pageDoc.push({ pageId, update, nonce: `n${suffix()}`, relay });
      pending.splice(0, count);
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

function appendBlocks(copy, ...blocks) {
  const fragment = pageFragment(copy.doc);
  copy.doc.transact(() => fragment.insert(fragment.length, blocks.map(jsonToYXml)));
}

const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
const proposal = (t, overrides) => ({ workspaceId: t.ws.id, question: "Do we ship on Friday?", idempotencyKey: randomUUID(), ...overrides });

after(async () => {
  setLiveDriverForTests(undefined);
  setDeriveSchedulerForTests(null);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

// ---------------------------------------------------------------------------
// Data (NFR-1)
// ---------------------------------------------------------------------------

test("the migration's CHECKs keep pages, references and sources consistent", async () => {
  const t = await team();
  await assert.rejects(page(t, t.ada, { kind: "DATABASE" }));
  await assert.rejects(page(t, t.ada, { access: "PRIVATE", isTemplate: true }));
  await assert.rejects(page(t, t.ada, { title: "x".repeat(201) }));
  await assert.rejects(page(t, t.ada, { access: "PRIVATE", verifiedAt: new Date(), verifiedUntil: new Date(), verifiedByLabel: "Ada" }));
  await assert.rejects(page(t, t.ada, { verifiedAt: new Date() }));
  const database = await page(t, t.ada, { kind: "DATABASE", dbSchema: { properties: [{ id: "title", name: "Name", type: "title" }] } });
  const parent = await page(t, t.ada);
  await assert.rejects(page(t, t.ada, { databaseId: database.id, parentId: parent.id }));
  await assert.rejects(prisma.pageReference.create({ data: { workspaceId: t.ws.id, pageId: parent.id, blockId: "b1", kind: "PAGE_LINK", targetKey: "user:x", targetUserId: t.ada.id, snippet: "" } }));
  await assert.rejects(prisma.pageVersion.create({ data: { workspaceId: t.ws.id, pageId: parent.id, kind: "NAMED", seq: 0, title: "", state: new Uint8Array([1]), createdByLabel: "Ada" } }));
  // Relaxed CHECKs: a saved page and an attached page file are allowed.
  await prisma.savedItem.create({ data: { userId: t.ada.id, workspaceId: t.ws.id, pageId: parent.id } });
  await prisma.attachment.create({ data: { workspaceId: t.ws.id, uploaderId: t.ada.id, key: `files/${t.ws.id}/${suffix()}`, fileName: "a.png", contentType: "image/png", size: 10, status: "ATTACHED", pageId: parent.id, attachedAt: new Date() } });
  // A decision's page source has no other source.
  const discussion = await prisma.discussion.create({ data: { workspaceId: t.ws.id, authorId: t.ada.id, title: "Launch", body: "When?" } });
  await assert.rejects(prisma.decision.create({ data: {
    workspaceId: t.ws.id, sourceWorkspaceId: t.ws.id, sourceDiscussionId: discussion.id, sourcePageId: parent.id, sourceDiscussionTitle: "Launch",
    createdByLabel: "Ada", question: "Ship?", idempotencyKey: randomUUID(),
  } }));
  // Existing decisions from discussions read unchanged.
  const fromDiscussion = await api(t.ada.id).decision.create(proposal(t, { sourceDiscussionId: discussion.id }));
  assert.equal(fromDiscussion.sourcePageId, null);
  const record = await api(t.ada.id).decision.getById({ workspaceId: t.ws.id, decisionId: fromDiscussion.id });
  assert.equal(record.pageSource, null);
});

// ---------------------------------------------------------------------------
// Document store (FR-20, FR-21, FR-56, NFR-12)
// ---------------------------------------------------------------------------

test("a session hands readers the state, their edit right and the page key", async () => {
  const t = await team();
  const locked = await page(t, t.ada, { access: "LOCKED" });
  const session = await api(t.sam.id).pageDoc.session({ pageId: locked.id });
  assert.equal(session.seq, 0);
  assert.equal(session.canEdit, false);
  assert.equal(session.channel, `doc:${locked.id}`);
  assert.equal(session.transport, process.env.LIVE_DRIVER === "local" ? "local" : process.env.LIVE_DRIVER === "ably" && process.env.ABLY_API_KEY ? "ably" : "poll");
  assert.deepEqual([...fromBase64(session.key)], [...await pageKey(locked.id)]);
  assert.equal(session.user.id, t.sam.id);
  assert.equal(session.user.name, "Sam Okoro");
  assert.equal((await api(t.ada.id).pageDoc.session({ pageId: locked.id })).canEdit, true);
  await expectCode(api(t.outsider.id).pageDoc.session({ pageId: locked.id }), "NOT_FOUND");
  const mine = await page(t, t.ada, { access: "PRIVATE" });
  await expectCode(api(t.owner.id).pageDoc.session({ pageId: mine.id }), "NOT_FOUND");
});

test("pushes are validated, ordered, stored, relayed sealed, and a repeated nonce returns the same seq", async () => {
  const t = await team();
  const doc = await page(t, t.ada);
  const ada = await openCopy(t.ada.id, doc.id);
  appendBlocks(ada, paragraph("b1", text("Hello")));
  const update = ada.take();
  const nonce = `n${suffix()}`;
  const first = await api(t.ada.id).pageDoc.push({ pageId: doc.id, update, nonce });
  const again = await api(t.ada.id).pageDoc.push({ pageId: doc.id, update, nonce });
  assert.deepEqual(first, { seq: 1 });
  assert.deepEqual(again, { seq: 1 });
  assert.equal(await prisma.pageUpdate.count({ where: { pageId: doc.id } }), 1);
  // Relayed once, sealed with the page key.
  assert.equal(docMessages.length, 1);
  assert.equal(docMessages[0].channel, `doc:${doc.id}`);
  assert.equal(docMessages[0].message.seq, 1);
  assert.equal(docMessages[0].message.by, t.ada.id);
  assert.deepEqual([...await open(await pageKey(doc.id), docMessages[0].message.data)], [...fromBase64(update)]);
  // A derive is scheduled; the page records who edited.
  assert.deepEqual(scheduled, [doc.id]);
  const stored = await prisma.page.findUniqueOrThrow({ where: { id: doc.id } });
  assert.equal(stored.lastSeq, 1);
  assert.equal(stored.lastEditedById, t.ada.id);
  assert.equal(stored.lastEditedLabel, "Ada Lovelace");
  assert.deepEqual(stored.pendingEditorIds, [t.ada.id]);
  // Not relayed when the sender sees nobody else (NFR-10).
  appendBlocks(ada, paragraph("b2", text("Alone")));
  await ada.push(false);
  assert.equal(docMessages.length, 1);
  // Another copy catches up by pulling.
  const sam = await openCopy(t.sam.id, doc.id);
  assert.equal(sam.seq, 2);
  assert.deepEqual(sam.json(), ada.json());
});

test("oversize, unreadable, invalid and too-large changes are refused, and readers cannot push", async () => {
  const t = await team();
  const doc = await page(t, t.ada);
  const ada = await openCopy(t.ada.id, doc.id);
  await expectCode(api(t.ada.id).pageDoc.push({ pageId: doc.id, update: toBase64(new Uint8Array([1, 2, 3, 250, 251])), nonce: `n${suffix()}` }), "BAD_REQUEST");
  // An element the schema does not know.
  ada.doc.transact(() => pageFragment(ada.doc).insert(0, [new Y.XmlElement("iframe")]));
  await expectCode(ada.push(), "BAD_REQUEST", /doesn't fit/);
  // A javascript: link.
  const js = await openCopy(t.ada.id, doc.id);
  appendBlocks(js, paragraph("b1", text("click", [{ type: "link", attrs: { href: "javascript:alert(1)" } }])));
  await expectCode(js.push(), "BAD_REQUEST", /http, https or mailto/);
  // More than 200,000 characters of text (FR-21).
  const big = await openCopy(t.ada.id, doc.id);
  appendBlocks(big, paragraph("b1", text("x".repeat(200_001))));
  await expectCode(big.push(), "BAD_REQUEST", /too large/);
  assert.equal(await prisma.pageUpdate.count({ where: { pageId: doc.id } }), 0, "nothing refused is stored");
  // Over 1 MB in one update.
  await expectCode(appendUpdate({ pageId: doc.id, userId: t.ada.id, update: new Uint8Array(1024 * 1024 + 1), nonce: `n${suffix()}` }), "BAD_REQUEST", /too large/);
  // Readers of a Locked page, the trash, others' private pages, outsiders.
  const locked = await page(t, t.ada, { access: "LOCKED" });
  const reader = await openCopy(t.sam.id, locked.id);
  appendBlocks(reader, paragraph("b1", text("Mine now")));
  await expectCode(reader.push(), "FORBIDDEN");
  await prisma.pageEditor.create({ data: { pageId: locked.id, workspaceId: t.ws.id, userId: t.sam.id } });
  assert.deepEqual(await reader.push(), { seq: 1 }, "a page editor may push");
  const trashed = await page(t, t.ada, { archivedAt: new Date() });
  const late = await openCopy(t.ada.id, trashed.id);
  appendBlocks(late, paragraph("b1", text("x")));
  await expectCode(late.push(), "FORBIDDEN", /trash/);
  const mine = await page(t, t.ada, { access: "PRIVATE" });
  await expectCode(api(t.owner.id).pageDoc.push({ pageId: mine.id, update: toBase64(new Uint8Array([0, 0])), nonce: `n${suffix()}` }), "NOT_FOUND");
  await expectCode(api(t.outsider.id).pageDoc.pull({ pageId: doc.id, after: 0 }), "NOT_FOUND");
});

test("derive writes text, references and to-dos, follows edits, and tells only readers", async () => {
  const t = await team();
  const target = await page(t, t.sam, { title: "Target" });
  const doc = await page(t, t.ada, { title: "Notes" });
  const ada = await openCopy(t.ada.id, doc.id);
  appendBlocks(ada,
    { type: "heading", attrs: { blockId: "h1", level: 1 }, content: [text("Weekly sync")] },
    paragraph("p1", text("Ask "), { type: "mention", attrs: { id: t.sam.id, label: "Sam Okoro" } }, text(" about "), { type: "pageLink", attrs: { pageId: target.id } }),
    { type: "decisionEmbed", attrs: { blockId: "e1", decisionId: "cdecision0000000000000001" } },
    { type: "taskList", attrs: { blockId: "tl" }, content: [{ type: "taskItem", attrs: { blockId: "t1", checked: false }, content: [paragraph("t1p", text("Ship "), { type: "mention", attrs: { id: t.sam.id, label: "Sam Okoro" } }, { type: "dateChip", attrs: { date: "2027-01-15" } })] }] },
  );
  await ada.push();
  const result = await withLiveChanges(() => derivePage(doc.id));
  assert.equal(result.derived, true);
  const derived = await prisma.page.findUniqueOrThrow({ where: { id: doc.id } });
  assert.equal(derived.derivedSeq, 1);
  assert.match(derived.plainText, /Weekly sync\nAsk @Sam Okoro about/);
  assert.ok(derived.wordCount >= 6);
  assert.equal(derived.contentJson.type, "doc");
  const refs = await prisma.pageReference.findMany({ where: { pageId: doc.id }, orderBy: { targetKey: "asc" } });
  assert.deepEqual(refs.map((ref) => `${ref.blockId} ${ref.kind}`).sort(), ["e1 DECISION_EMBED", "p1 MENTION", "p1 PAGE_LINK", "t1p MENTION"].sort());
  assert.equal(refs.find((ref) => ref.kind === "PAGE_LINK").targetPageId, target.id);
  const [task] = await prisma.pageTask.findMany({ where: { pageId: doc.id } });
  assert.equal(task.blockId, "t1");
  assert.equal(task.assigneeId, t.sam.id);
  assert.equal(task.dueOn.toISOString(), "2027-01-15T00:00:00.000Z");
  assert.equal(task.notifiedAssigneeId, t.sam.id);
  // Notifications are planned for the new mentions and the new owner.
  const pageEvents = () => queued.filter((event) => String(event.kind).startsWith("page_"));
  assert.deepEqual(pageEvents().map((event) => event.kind).sort(), ["page_mentions", "page_tasks_assigned"]);
  assert.deepEqual(pageEvents().find((event) => event.kind === "page_mentions").mentions.map((mention) => mention.blockId).sort(), ["p1", "t1p"]);
  assert.ok(published().some((notice) => notice.k === "page.content" && notice.g === doc.id && notice.channel === `ws:${t.ws.id}`));
  assert.ok(published().some((notice) => notice.k === "page.tasks" && notice.channel === `user:${t.sam.id}`));
  // Nothing new: nothing derived.
  assert.equal((await derivePage(doc.id)).derived, false);
  // Removing the link removes the backlink; the mention is not planned again.
  queued.length = 0;
  ada.doc.transact(() => {
    const p1 = pageFragment(ada.doc).get(1);
    p1.delete(0, p1.length);
    const run = new Y.XmlText();
    p1.insert(0, [run]);
    run.insert(0, "Nothing to link");
  });
  await ada.push();
  await derivePage(doc.id);
  assert.deepEqual((await prisma.pageReference.findMany({ where: { pageId: doc.id } })).map((ref) => ref.kind).sort(), ["DECISION_EMBED", "MENTION"]);
  assert.deepEqual(pageEvents(), []);
  // A private page's content notice reaches only its creator.
  sent.length = 0;
  const mine = await page(t, t.ada, { access: "PRIVATE" });
  const secret = await openCopy(t.ada.id, mine.id);
  appendBlocks(secret, paragraph("s1", text("Salary review")));
  await secret.push();
  await withLiveChanges(() => derivePage(mine.id));
  assert.deepEqual(published().filter((notice) => notice.g === mine.id).map((notice) => notice.channel), [`user:${t.ada.id}`]);
  assert.ok(published().every((notice) => !notice.channel.startsWith("ws:") || notice.g !== mine.id));
});

test("compaction folds the log into the snapshot, and an old pull gets a reset", async () => {
  const t = await team();
  const doc = await page(t, t.ada);
  const ada = await openCopy(t.ada.id, doc.id);
  for (let index = 0; index < 101; index += 1) {
    appendBlocks(ada, paragraph(`b${index}`, text(`Line ${index}`)));
    await ada.push(false);
  }
  const result = await derivePage(doc.id);
  assert.equal(result.compacted, true);
  const compacted = await prisma.page.findUniqueOrThrow({ where: { id: doc.id } });
  assert.equal(compacted.docSeq, 101);
  assert.ok(compacted.docState.length > 0);
  assert.equal(await prisma.pageUpdate.count({ where: { pageId: doc.id } }), 0);
  const reset = await pullUpdates(doc.id, 50);
  assert.equal(reset.kind, "reset");
  assert.equal(reset.seq, 101);
  const fresh = new Y.Doc();
  Y.applyUpdate(fresh, reset.state);
  assert.deepEqual(docToJson(fresh), ada.json());
  assert.deepEqual(await pullUpdates(doc.id, 101), { kind: "updates", seq: 101, updates: [] });
  // Pushes continue after compaction.
  appendBlocks(ada, paragraph("after", text("After")));
  assert.deepEqual(await ada.push(), { seq: 102 });
  assert.deepEqual(docToJson((await loadDoc(prisma, doc.id)).doc), ada.json());
});

test("server edits append and relay like a browser's, and empty edits store nothing", async () => {
  const t = await team();
  const locked = await page(t, t.ada, { access: "LOCKED" });
  const ada = await openCopy(t.ada.id, locked.id);
  appendBlocks(ada, paragraph("p1", text("Decided: ship Friday")), { type: "taskList", attrs: { blockId: "tl" }, content: [{ type: "taskItem", attrs: { blockId: "t1", checked: false }, content: [paragraph("t1p", text("Book the room"))] }] });
  await ada.push();
  docMessages.length = 0;
  const inserted = await editPageDoc(locked.id, { userId: t.sam.id }, (fragment) => {
    insertBlockAfter(fragment, "p1", { type: "decisionEmbed", attrs: { decisionId: "cdecision0000000000000001" } });
  });
  assert.deepEqual(inserted, { seq: 2 });
  assert.equal(docMessages.length, 1, "relayed to open copies");
  assert.equal(docMessages[0].message.by, t.sam.id);
  const ticked = await editPageDoc(locked.id, null, (fragment) => { assert.equal(setBlockAttrs(fragment, "t1", { checked: true }), true); });
  assert.deepEqual(ticked, { seq: 3 });
  assert.equal(await editPageDoc(locked.id, null, () => undefined), null);
  // A block that is gone: the embed goes at the end.
  await editPageDoc(locked.id, null, (fragment) => { insertBlockAfter(fragment, "missing", { type: "decisionEmbed", attrs: { decisionId: "cdecision0000000000000002" } }); });
  await ada.catchUp();
  const types = ada.json().content.map((node) => node.type);
  assert.deepEqual(types, ["paragraph", "decisionEmbed", "taskList", "decisionEmbed"]);
  assert.equal(ada.json().content[2].content[0].attrs.checked, true);
  const updates = await prisma.pageUpdate.findMany({ where: { pageId: locked.id }, orderBy: { seq: "asc" }, select: { userId: true, nonce: true } });
  assert.equal(updates[1].userId, t.sam.id);
  assert.equal(updates[2].userId, null);
  assert.match(updates[2].nonce, /^srv:/);
  // A page made from content starts with it, with new block ids.
  const fromTemplate = await page(t, t.ada, { docState: createDocFromJson(withFreshBlockIds({ type: "doc", content: [paragraph("tpl", text("From a template"))] })) });
  const copy = await openCopy(t.sam.id, fromTemplate.id);
  assert.equal(copy.json().content[0].content[0].text, "From a template");
  assert.notEqual(copy.json().content[0].attrs.blockId, "tpl");
});

// ---------------------------------------------------------------------------
// Decisions from a page (FR-30, FR-70, NFR-2)
// ---------------------------------------------------------------------------

test("a decision proposed from a page keeps its source, and a private page lends no title", async () => {
  const t = await team();
  const locked = await page(t, t.ada, { title: "Launch plan", access: "LOCKED" });
  const created = await withLiveChanges(() => api(t.sam.id).decision.create(proposal(t, { sourcePageId: locked.id, sourcePageBlockId: "p1", sourceQuote: "We ship on Friday" })));
  assert.equal(created.sourcePageId, locked.id);
  assert.equal(created.sourcePageBlockId, "p1");
  assert.equal(created.sourceQuote, "We ship on Friday");
  assert.equal(created.sourceDiscussionTitle, "Launch plan");
  const event = await prisma.activityEvent.findFirstOrThrow({ where: { subjectId: created.id } });
  assert.equal(event.kind, "DECISION_PROPOSED_FROM_PAGE");
  assert.equal(event.summary.pageTitle, "Launch plan");
  assert.ok(published().some((notice) => notice.k === "page.content" && notice.g === locked.id && notice.x === created.id));
  const record = await api(t.ada.id).decision.getById({ workspaceId: t.ws.id, decisionId: created.id });
  assert.deepEqual(record.pageSource, { visible: true, pageId: locked.id, blockId: "p1", title: "Launch plan", quote: "We ship on Friday" });
  assert.equal(record.source, null, "a page quote is not a comment source");

  sent.length = 0;
  const mine = await page(t, t.ada, { title: "Salary bands", access: "PRIVATE" });
  const fromPrivate = await withLiveChanges(() => api(t.ada.id).decision.create(proposal(t, { sourcePageId: mine.id, sourcePageBlockId: "s1", sourceQuote: "Raise the floor" })));
  assert.equal(fromPrivate.sourceDiscussionTitle, "A private page");
  const privateEvent = await prisma.activityEvent.findFirstOrThrow({ where: { subjectId: fromPrivate.id } });
  assert.equal(privateEvent.summary.pageId, undefined);
  assert.equal(privateEvent.summary.pageTitle, undefined);
  for (const notice of published().filter((item) => item.channel.startsWith("ws:"))) assert.notEqual(notice.g, mine.id);
  assert.deepEqual(published().filter((notice) => notice.g === mine.id).map((notice) => notice.channel), [`user:${t.ada.id}`]);
  const seenBySam = await api(t.sam.id).decision.getById({ workspaceId: t.ws.id, decisionId: fromPrivate.id });
  assert.deepEqual(seenBySam.pageSource, { visible: false, pageId: null, blockId: null, title: "A private page", quote: "Raise the floor" });
  // Others can't propose from it, and a page source stands alone.
  await expectCode(api(t.sam.id).decision.create(proposal(t, { sourcePageId: mine.id, sourcePageBlockId: "s1", sourceQuote: "x" })), "NOT_FOUND");
  await expectCode(api(t.sam.id).decision.create(proposal(t, { sourcePageId: locked.id, sourceQuote: "x" })), "BAD_REQUEST");
  const discussion = await prisma.discussion.create({ data: { workspaceId: t.ws.id, authorId: t.ada.id, title: "Launch", body: "When?" } });
  await expectCode(api(t.sam.id).decision.create(proposal(t, { sourcePageId: locked.id, sourcePageBlockId: "p1", sourceQuote: "x", sourceDiscussionId: discussion.id })), "BAD_REQUEST");
});

// ---------------------------------------------------------------------------
// Access (FR-73, NFR-2, NFR-7)
// ---------------------------------------------------------------------------

test("leaving a workspace clears ownership and verification and removes page editors", async () => {
  const t = await team();
  const verified = await page(t, t.sam, { title: "Runbook", access: "LOCKED", verifiedAt: new Date(), verifiedById: t.sam.id, verifiedByLabel: "Sam Okoro", verifiedUntil: new Date(Date.now() + 86_400_000), editorsSinceVerified: [t.ada.id] });
  const locked = await page(t, t.ada, { access: "LOCKED" });
  await prisma.pageEditor.create({ data: { pageId: locked.id, workspaceId: t.ws.id, userId: t.sam.id } });
  const mine = await page(t, t.sam, { access: "PRIVATE" });
  await withLiveChanges(() => api(t.sam.id).workspace.leave({ workspaceId: t.ws.id }));
  const after = await prisma.page.findUniqueOrThrow({ where: { id: verified.id } });
  assert.equal(after.ownerId, null);
  assert.equal(after.verifiedAt, null);
  assert.equal(after.verifiedUntil, null);
  assert.deepEqual(after.editorsSinceVerified, []);
  assert.equal(await prisma.pageEditor.count({ where: { userId: t.sam.id } }), 0);
  assert.equal((await prisma.page.findUniqueOrThrow({ where: { id: mine.id } })).ownerId, t.sam.id, "private pages stay theirs");
  await expectCode(requirePage(prisma, t.sam.id, mine.id, "read"), "NOT_FOUND");
  assert.ok(published().some((notice) => notice.k === "page.changed" && notice.g === verified.id));
  // Removed by a manager: the same.
  const owned = await page(t, t.ada, { access: "LOCKED" });
  await api(t.owner.id).workspace.removeMember({ workspaceId: t.ws.id, userId: t.ada.id });
  assert.equal((await prisma.page.findUniqueOrThrow({ where: { id: owned.id } })).ownerId, null);
});

test("private pages, templates, the trash and private databases stay off every read path", async () => {
  const t = await team();
  const open = await page(t, t.ada, { title: "Open" });
  const mine = await page(t, t.ada, { title: "Ada's draft", access: "PRIVATE" });
  const template = await page(t, t.ada, { title: "Template", isTemplate: true });
  const trashed = await page(t, t.ada, { title: "Old", archivedAt: new Date() });
  const privateDb = await page(t, t.ada, { title: "Private db", kind: "DATABASE", access: "PRIVATE", dbSchema: { properties: [{ id: "title", name: "Name", type: "title" }] } });
  const row = await page(t, t.ada, { title: "Row", databaseId: privateDb.id });
  const ids = [open.id, mine.id, template.id, trashed.id, privateDb.id, row.id];
  const raw = async (userId, options) => (await prisma.$queryRaw`SELECT p."id" FROM "Page" p WHERE p."id" IN (${Prisma.join(ids)}) AND ${readablePageFilter(userId, options)}`).map((r) => r.id).sort();
  const typed = async (userId, options) => (await prisma.page.findMany({ where: { id: { in: ids }, ...readablePageWhere(userId, options) }, select: { id: true } })).map((r) => r.id).sort();
  for (const read of [raw, typed]) {
    assert.deepEqual(await read(t.sam.id), [open.id], `${read.name}: others see only the open page`);
    assert.deepEqual(await read(t.owner.id), [open.id], `${read.name}: managers have no bypass`);
    assert.deepEqual(await read(t.ada.id), [open.id, mine.id, privateDb.id, row.id].sort(), `${read.name}: the creator sees their own`);
    assert.deepEqual(await read(t.sam.id, { templates: true, trashed: true }), [open.id, template.id, trashed.id].sort(), `${read.name}: templates and trash when asked`);
    assert.deepEqual(await read(t.outsider.id, { templates: true, trashed: true }), [], `${read.name}: outsiders see nothing`);
  }
  // A row answers to its database.
  await expectCode(requirePage(prisma, t.sam.id, row.id, "read"), "NOT_FOUND");
  assert.equal((await requirePage(prisma, t.ada.id, row.id, "edit")).viewer.canEdit, true);
});

test("tokens and the local stream grant page channels only for readable pages", async () => {
  const t = await team();
  const open = await page(t, t.ada);
  const mine = await page(t, t.ada, { access: "PRIVATE" });
  const samChannels = await liveChannelsFor(t.sam.id, [open.id, mine.id]);
  assert.ok(samChannels.includes(`doc:${open.id}`));
  assert.ok(!samChannels.includes(`doc:${mine.id}`));
  assert.ok((await liveChannelsFor(t.ada.id, [mine.id])).includes(`doc:${mine.id}`));
  assert.ok(!(await liveChannelsFor(t.outsider.id, [open.id])).some((channel) => channel.startsWith("doc:")));
  const token = await api(t.sam.id).live.token({ docs: [open.id, mine.id] });
  if (token.driver !== "off") {
    assert.ok(token.channels.includes(`doc:${open.id}`));
    assert.ok(!token.channels.includes(`doc:${mine.id}`));
  }
});

// ---------------------------------------------------------------------------
// Stub routers and the sweep
// ---------------------------------------------------------------------------

test("routers check their input before anything else", async () => {
  const t = await team();
  const doc = await page(t, t.ada);
  const caller = api(t.ada.id);
  await expectCode(caller.page.update({ pageId: doc.id }), "BAD_REQUEST");
  await expectCode(caller.pageVerify.verify({ pageId: doc.id, days: 30, until: "2027-03-01" }), "BAD_REQUEST");
});

test("the sweep derives what pushes left underived and keeps session-end versions", async () => {
  const t = await team();
  const doc = await page(t, t.ada);
  const ada = await openCopy(t.ada.id, doc.id);
  appendBlocks(ada, paragraph("p1", text("Swept")));
  await ada.push();
  const long = new Date(Date.now() - 10 * 60 * 1000);
  await prisma.page.update({ where: { id: doc.id }, data: { lastEditedAt: long } });
  const report = await withLiveChanges(() => runKnowledgeSweep(new Date(), Date.now() + 30_000));
  assert.ok(report.derived >= 1);
  assert.ok(report.versions >= 1);
  assert.deepEqual(Object.keys(report.steps).sort(), ["purgeTrash", "thinVersions", "verificationsDue"]);
  const swept = await prisma.page.findUniqueOrThrow({ where: { id: doc.id } });
  assert.equal(swept.derivedSeq, 1);
  assert.equal(swept.plainText, "Swept");
  assert.deepEqual(swept.pendingEditorIds, []);
  const [version] = await prisma.pageVersion.findMany({ where: { pageId: doc.id } });
  assert.equal(version.kind, "AUTO");
  assert.deepEqual(version.editorIds, [t.ada.id]);
  assert.deepEqual(version.editorLabels, ["Ada Lovelace"]);
  assert.ok(published().some((notice) => notice.k === "page.versions" && notice.g === doc.id));
});

// ---------------------------------------------------------------------------
// Convergence (FR-52, NFR-6)
// ---------------------------------------------------------------------------

// A small seeded random generator, so a failure can be replayed: the seed
// drives every choice and the Yjs client ids, and a failure prints it.
// CONVERGENCE_SEED replays one seed; CONVERGENCE_RUNS runs that many seeds
// from it in a row (a local soak).
function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

test("three editors with concurrent random edits, delays, reordering and drops converge with the server", async () => {
  const first = Number(process.env.CONVERGENCE_SEED ?? 20270101);
  const runs = Number(process.env.CONVERGENCE_RUNS ?? 1);
  for (let seed = first; seed < first + runs; seed += 1) {
    try {
      await convergence(seed);
    } catch (error) {
      error.message = `${error.message}
Replay with CONVERGENCE_SEED=${seed}`;
      console.error(`Convergence failed with seed ${seed}; replay with CONVERGENCE_SEED=${seed}`);
      throw error;
    }
  }
});

async function convergence(seed) {
  const t = await team();
  const doc = await page(t, t.ada, { title: "Together" });
  const rand = random(seed);
  const pick = (items) => items[Math.floor(rand() * items.length)];
  const key = await pageKey(doc.id);
  const people = [t.ada, t.sam, t.admin];
  const editors = [];
  for (const [index, person] of people.entries()) {
    // Distinct, seeded client ids (Yjs ids are 32-bit unsigned).
    const copy = await openCopy(person.id, doc.id, ((Math.floor(rand() * 2 ** 30) * 4) + index) >>> 0);
    editors.push({ person, copy, queue: [], inbox: [] });
  }
  appendBlocks(editors[0].copy, paragraph("seed", text("Start")));
  editors[0].queue.push(editors[0].copy.take());

  let blockCounter = 0;
  const edit = (editor) => {
    const fragment = pageFragment(editor.copy.doc);
    const paragraphs = fragment.toArray().filter((node) => node instanceof Y.XmlElement && node.nodeName === "paragraph");
    const choice = rand();
    editor.copy.doc.transact(() => {
      if (!paragraphs.length || choice < 0.15) {
        blockCounter += 1;
        fragment.insert(Math.floor(rand() * (fragment.length + 1)), [jsonToYXml(paragraph(`c${blockCounter}`, text(`new ${blockCounter} `)))]);
        return;
      }
      const target = pick(paragraphs);
      let run = target.toArray().find((node) => node instanceof Y.XmlText);
      if (!run) {
        run = new Y.XmlText();
        target.insert(0, [run]);
      }
      const length = run.length;
      if (choice < 0.6 || length < 3) run.insert(Math.floor(rand() * (length + 1)), pick(["a", "bc", " de ", "fgh"]));
      else if (choice < 0.75) run.delete(Math.floor(rand() * (length - 1)), 1 + Math.floor(rand() * 2));
      else if (choice < 0.88) run.format(Math.floor(rand() * (length - 1)), 1 + Math.floor(rand() * 2), { bold: {} });
      else if (paragraphs.length > 1) {
        // A block move: delete it and insert its copy elsewhere.
        const index = fragment.toArray().indexOf(target);
        const json = docToJson(editor.copy.doc).content[index];
        fragment.delete(index, 1);
        fragment.insert(Math.floor(rand() * (fragment.length + 1)), [jsonToYXml(json)]);
      }
    });
    const update = editor.copy.take();
    if (update) editor.queue.push(update);
  };

  // Server messages reach each editor late, out of order, or not at all.
  const deliver = (editor, all = false) => {
    while (editor.inbox.length && (all || rand() < 0.5)) {
      const index = all ? 0 : Math.floor(rand() * editor.inbox.length);
      const [message] = editor.inbox.splice(index, 1);
      return message;
    }
    return null;
  };
  const applyRelayed = async (editor, message) => {
    if (!message.data) return;
    Y.applyUpdate(editor.copy.doc, await open(key, message.data), "remote");
  };

  for (let round = 0; round < 60; round += 1) {
    for (const editor of editors) if (rand() < 0.7) edit(editor);
    // Pushes in a random order across editors, in order for each editor.
    const ready = editors.filter((editor) => editor.queue.length);
    while (ready.length) {
      const [editor] = ready.splice(Math.floor(rand() * ready.length), 1);
      const update = editor.queue.shift();
      const before = docMessages.length;
      const result = await api(editor.person.id).pageDoc.push({ pageId: doc.id, update, nonce: `n${suffix()}` });
      assert.ok(result.seq > 0);
      for (const message of docMessages.slice(before)) {
        for (const other of editors) if (rand() > 0.1) other.inbox.push(message.message);
      }
      if (editor.queue.length) ready.push(editor);
    }
    for (const editor of editors) {
      let message = deliver(editor);
      while (message) {
        await applyRelayed(editor, message);
        message = deliver(editor);
      }
    }
    if (round === 30) await derivePage(doc.id, { force: true });
  }
  // Everyone flushes and catches up: delivered messages, then a pull for gaps and drops.
  for (const editor of editors) {
    for (let message = deliver(editor, true); message; message = deliver(editor, true)) await applyRelayed(editor, message);
    editor.copy.seq = 0;
    await editor.copy.catchUp();
  }
  // A last round of marked inserts, never deleted, must all be present.
  for (const editor of editors) {
    appendBlocks(editor.copy, paragraph(`mark-${editor.person.id}`, text(`MARK ${editor.person.name}`)));
    await editor.copy.push();
  }
  for (const editor of editors) {
    editor.copy.seq = 0;
    await editor.copy.catchUp();
  }
  const server = docToJson((await loadDoc(prisma, doc.id)).doc);
  for (const editor of editors) assert.deepEqual(editor.copy.json(), server, `${editor.person.name} converged`);
  await derivePage(doc.id, { force: true });
  const derived = await prisma.page.findUniqueOrThrow({ where: { id: doc.id } });
  for (const person of people) assert.match(derived.plainText, new RegExp(`MARK ${person.name}`));
  assert.deepEqual(derived.contentJson, server);
  assert.equal(await prisma.pageUpdate.count({ where: { pageId: doc.id, seq: { gt: derived.docSeq } } }), derived.lastSeq - derived.docSeq);
}
