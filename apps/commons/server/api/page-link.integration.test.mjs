import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Decisions in pages, row 5 (H4 TDD, test plan; FRD FR-27 to FR-33, NFR-2,
// NFR-7) against a real database: backlinks follow edits and the trash and
// respect readability; propose from a page writes the source, the event and
// the embed (also on Locked pages and when the block was deleted, once even
// when retried); "Decisions from this page" lists sourced and embedded
// decisions once; embeds carry the live record; a decision's "Pages" hide
// private sources. Content is written through the real document store
// (editPageDoc) and projected by the real derive, as browsers' changes are.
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
const { editPageDoc, loadDoc } = jiti("../pages/doc-store.ts");
const { derivePage, setDeriveSchedulerForTests } = jiti("../pages/derive.ts");
const { afterDecisionFromPage } = jiti("../pages/after-decision.ts");
const { docToJson, jsonToYXml } = jiti("../../lib/pages/schema/index.ts");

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
// Derives scheduled after server edits are collected, not run: tests derive explicitly.
const scheduled = [];
setDeriveSchedulerForTests((pageId) => { scheduled.push(pageId); });
beforeEach(() => { sent.length = 0; docMessages.length = 0; scheduled.length = 0; });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `pl-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `pl_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team() {
  const [owner, ada, sam, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Pages", slug: `pl-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  // A second workspace for foreign records.
  const other = await api(outsider.id).workspace.create({ name: "Elsewhere", slug: `pl-${suffix().slice(0, 20)}` });
  return { ws, other, owner, ada, sam, outsider };
}

let positionCounter = 100;
// Pages written directly: row 2 builds the service that creates them.
async function page(t, creator, extra = {}) {
  positionCounter += 1;
  return prisma.page.create({
    data: {
      workspaceId: extra.workspaceId ?? t.ws.id, position: String(positionCounter), title: extra.title ?? "Runbook", createdById: creator.id, createdByLabel: creator.name,
      ownerId: creator.id, ...extra,
    },
  });
}

const text = (value) => ({ type: "text", text: value });
const paragraph = (blockId, ...content) => ({ type: "paragraph", attrs: { blockId }, content });
const link = (pageId) => ({ type: "pageLink", attrs: { pageId } });
const chip = (decisionId) => ({ type: "decisionChip", attrs: { decisionId } });
const embed = (blockId, decisionId) => ({ type: "decisionEmbed", attrs: { blockId, decisionId } });

// The page's content becomes these blocks through the document store, then derive projects it.
async function write(pageRow, author, ...blocks) {
  await editPageDoc(pageRow.id, { userId: author.id }, (fragment) => {
    fragment.delete(0, fragment.length);
    fragment.insert(0, blocks.map(jsonToYXml));
  });
  await derivePage(pageRow.id, { force: true });
}

const blocksOf = async (pageId) => docToJson((await loadDoc(prisma, pageId)).doc).content ?? [];
const proposal = (t, overrides) => ({ workspaceId: t.ws.id, question: "Do we ship on Friday?", idempotencyKey: randomUUID(), ...overrides });
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));

async function discussionDecision(t, author, question) {
  const discussion = await prisma.discussion.create({ data: { workspaceId: t.ws.id, authorId: author.id, title: "Launch", body: "When?" } });
  return api(author.id).decision.create(proposal(t, { sourceDiscussionId: discussion.id, question }));
}

async function expectCode(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    return true;
  });
}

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
// Backlinks (FR-27, FR-33, NFR-2)
// ---------------------------------------------------------------------------

test("backlinks follow edits and the trash, and show only pages the reader can read", async () => {
  const t = await team();
  const target = await page(t, t.sam, { title: "Launch plan" });
  const sync = await page(t, t.ada, { title: "Weekly sync", icon: "🗓️" });
  const locked = await page(t, t.ada, { title: "Runbook", access: "LOCKED" });
  const diary = await page(t, t.ada, { title: "Diary", access: "PRIVATE" });
  await write(sync, t.ada, paragraph("s0", text("Agenda")), paragraph("s1", text("See "), link(target.id), text(" for dates")), paragraph("s2", text("Again "), link(target.id)));
  await write(locked, t.ada, paragraph("l1", text("Steps in "), link(target.id)));
  await write(diary, t.ada, paragraph("d1", text("Worried about "), link(target.id)));
  // A page linking itself is not its own backlink.
  await write(target, t.sam, paragraph("t1", text("This page: "), link(target.id)));

  const forSam = await api(t.sam.id).pageLink.backlinks({ pageId: target.id });
  assert.deepEqual(forSam.map((item) => item.title).sort(), ["Runbook", "Weekly sync"]);
  const fromSync = forSam.find((item) => item.pageId === sync.id);
  assert.equal(fromSync.icon, "🗓️");
  // Each page once, with its first linking block's text.
  assert.equal(fromSync.blockId, "s1");
  assert.match(fromSync.snippet, /^See /);
  // The private page's creator sees her own link; nobody else does (NFR-2).
  const forAda = await api(t.ada.id).pageLink.backlinks({ pageId: target.id });
  assert.deepEqual(forAda.map((item) => item.title).sort(), ["Diary", "Runbook", "Weekly sync"]);
  // Outsiders and private pages answer NOT_FOUND (NFR-7).
  await expectCode(api(t.outsider.id).pageLink.backlinks({ pageId: target.id }), "NOT_FOUND");
  await expectCode(api(t.sam.id).pageLink.backlinks({ pageId: diary.id }), "NOT_FOUND");

  // Removing the link from the text removes the backlink on the next derive (FR-33).
  await write(sync, t.ada, paragraph("s0", text("Agenda, no links now")));
  assert.deepEqual((await api(t.sam.id).pageLink.backlinks({ pageId: target.id })).map((item) => item.title), ["Runbook"]);
  // A page in the trash leaves the list (FR-8).
  await prisma.page.update({ where: { id: locked.id }, data: { archivedAt: new Date(), archivedById: t.ada.id, archiveRootId: locked.id } });
  assert.deepEqual(await api(t.sam.id).pageLink.backlinks({ pageId: target.id }), []);
});

// ---------------------------------------------------------------------------
// Propose from a page (FR-30)
// ---------------------------------------------------------------------------

test("a decision proposed from a page is embedded right after its block, also on Locked pages", async () => {
  const t = await team();
  const locked = await page(t, t.ada, { title: "Launch plan", access: "LOCKED" });
  await write(locked, t.ada, paragraph("p1", text("We ship on Friday")), paragraph("p2", text("Then we celebrate")));
  docMessages.length = 0;
  scheduled.length = 0;

  // Sam can only read the page, and still proposes from it.
  const key = randomUUID();
  const created = await withLiveChanges(() => api(t.sam.id).decision.create(proposal(t, { idempotencyKey: key, sourcePageId: locked.id, sourcePageBlockId: "p1", sourceQuote: "We ship on Friday" })));
  assert.equal(created.sourcePageId, locked.id);
  assert.equal(created.sourcePageBlockId, "p1");
  assert.equal(created.sourceQuote, "We ship on Friday");
  const event = await prisma.activityEvent.findFirstOrThrow({ where: { subjectId: created.id } });
  assert.equal(event.kind, "DECISION_PROPOSED_FROM_PAGE");
  assert.equal(event.summary.pageTitle, "Launch plan");

  const blocks = await blocksOf(locked.id);
  assert.deepEqual(blocks.map((block) => block.type), ["paragraph", "decisionEmbed", "paragraph"]);
  assert.equal(blocks[1].attrs.decisionId, created.id);
  assert.ok(blocks[1].attrs.blockId, "the embed gets a block id");
  // Stored as Sam's server edit, relayed to open editors, and derived next.
  const last = await prisma.pageUpdate.findFirstOrThrow({ where: { pageId: locked.id }, orderBy: { seq: "desc" } });
  assert.equal(last.userId, t.sam.id);
  assert.match(last.nonce, /^srv:/);
  assert.deepEqual(docMessages.map((item) => item.channel), [`doc:${locked.id}`]);
  assert.deepEqual(scheduled, [locked.id]);
  // "Decisions from this page" refreshes for the page's readers.
  assert.ok(published().some((notice) => notice.k === "page.content" && notice.g === locked.id && notice.x === created.id));

  // A retried proposal (same key) and a re-run hook add no second embed.
  const again = await api(t.sam.id).decision.create(proposal(t, { idempotencyKey: key, sourcePageId: locked.id, sourcePageBlockId: "p1", sourceQuote: "We ship on Friday" }));
  assert.equal(again.id, created.id);
  await afterDecisionFromPage({ id: created.id, workspaceId: t.ws.id, sourcePageId: locked.id, sourcePageBlockId: "p1", createdById: t.sam.id });
  assert.equal((await blocksOf(locked.id)).filter((block) => block.type === "decisionEmbed").length, 1);

  // The embed is a reference: derive lists the page under the decision.
  await derivePage(locked.id, { force: true });
  const embedRef = await prisma.pageReference.findFirstOrThrow({ where: { pageId: locked.id, kind: "DECISION_EMBED" } });
  assert.equal(embedRef.targetDecisionId, created.id);
});

test("when the source block was deleted, the embed goes at the end of the page", async () => {
  const t = await team();
  const doc = await page(t, t.ada, { title: "Notes" });
  await write(doc, t.ada, paragraph("p1", text("Intro")), paragraph("p2", text("Outro")));
  const created = await api(t.ada.id).decision.create(proposal(t, { sourcePageId: doc.id, sourcePageBlockId: "gone", sourceQuote: "Deleted line" }));
  const blocks = await blocksOf(doc.id);
  assert.deepEqual(blocks.map((block) => block.type), ["paragraph", "paragraph", "decisionEmbed"]);
  assert.equal(blocks[2].attrs.decisionId, created.id);
  // A page purged since the proposal is left alone.
  await afterDecisionFromPage({ id: created.id, workspaceId: t.ws.id, sourcePageId: "cmissingpage0000000000000", sourcePageBlockId: null, createdById: t.ada.id });
});

// ---------------------------------------------------------------------------
// Decisions from this page and embeds (FR-28, FR-29, FR-31)
// ---------------------------------------------------------------------------

test("decisions from a page lists sourced and embedded decisions once each, without deleted ones", async () => {
  const t = await team();
  const doc = await page(t, t.ada, { title: "Launch plan" });
  const embedded = await discussionDecision(t, t.sam, "Hire a designer?");
  const gone = await discussionDecision(t, t.sam, "Use the old logo?");
  await write(doc, t.ada, paragraph("p1", text("We ship on Friday")), embed("e1", embedded.id), embed("e2", gone.id), paragraph("p2", text("Mentions "), chip(embedded.id)));
  const sourced = await api(t.ada.id).decision.create(proposal(t, { sourcePageId: doc.id, sourcePageBlockId: "p1", sourceQuote: "We ship on Friday" }));
  // Sourced but not embedded yet (derive has not run): listed once as sourced.
  let items = await api(t.sam.id).pageLink.decisionsFrom({ pageId: doc.id });
  assert.deepEqual(items.map((item) => [item.decision.question, item.sourced, item.embedded]), [
    ["Hire a designer?", false, true],
    ["Use the old logo?", false, true],
    ["Do we ship on Friday?", true, false],
  ]);
  await derivePage(doc.id, { force: true });
  await prisma.decision.update({ where: { id: gone.id }, data: { deletedAt: new Date(), deletedById: t.sam.id } });
  items = await api(t.sam.id).pageLink.decisionsFrom({ pageId: doc.id });
  assert.deepEqual(items.map((item) => [item.decision.question, item.sourced, item.embedded]), [
    ["Hire a designer?", false, true],
    ["Do we ship on Friday?", true, true],
  ]);
  const card = items[1].decision;
  assert.equal(card.id, sourced.id);
  assert.equal(card.status, "PROPOSED");
  assert.deepEqual(card.owner, { id: t.ada.id, label: "Ada Lovelace" });
  // A private page's decisions are its creator's to list.
  const mine = await page(t, t.ada, { access: "PRIVATE" });
  await expectCode(api(t.sam.id).pageLink.decisionsFrom({ pageId: mine.id }), "NOT_FOUND");
  assert.deepEqual(await api(t.ada.id).pageLink.decisionsFrom({ pageId: mine.id }), []);
});

test("embeds carry the live record: status, outcome once decided, owner, reviews, revisit, supersession and deletion", async () => {
  const t = await team();
  const doc = await page(t, t.ada, { title: "Launch plan" });
  const proposed = await discussionDecision(t, t.sam, "Do we ship on Friday?");
  await prisma.decision.update({ where: { id: proposed.id }, data: { outcome: "Draft outcome", revisitAt: new Date("2027-04-03T00:00:00.000Z") } });
  await prisma.decisionReview.createMany({ data: [
    { workspaceId: t.ws.id, decisionId: proposed.id, reviewerId: t.ada.id, reviewerLabel: "Ada", requestedByLabel: "Sam", state: "APPROVED" },
    { workspaceId: t.ws.id, decisionId: proposed.id, reviewerId: t.owner.id, reviewerLabel: "Olu", requestedByLabel: "Sam", state: "PENDING" },
    { workspaceId: t.ws.id, decisionId: proposed.id, reviewerId: t.outsider.id, reviewerLabel: "Out", requestedByLabel: "Sam", state: "WITHDRAWN" },
  ] });
  const old = await discussionDecision(t, t.sam, "Ship on Mondays?");
  const replacement = await discussionDecision(t, t.sam, "Ship on Thursdays?");
  await prisma.decision.update({ where: { id: old.id }, data: { status: "SUPERSEDED", outcome: "Mondays", supersededAt: new Date() } });
  await prisma.decisionSupersession.create({ data: { workspaceId: t.ws.id, previousDecisionId: old.id, replacementDecisionId: replacement.id, reason: "Thursdays work better", authorizedByLabel: "Olu" } });
  const deleted = await discussionDecision(t, t.sam, "Deleted?");
  await prisma.decision.update({ where: { id: deleted.id }, data: { deletedAt: new Date() } });
  const foreignDiscussion = await prisma.discussion.create({ data: { workspaceId: t.other.id, authorId: t.outsider.id, title: "Theirs", body: "x" } });
  const foreign = await api(t.outsider.id).decision.create({ workspaceId: t.other.id, question: "Their secret?", idempotencyKey: randomUUID(), sourceDiscussionId: foreignDiscussion.id });

  const unknown = "cunknowndecision000000000";
  const cards = await api(t.sam.id).pageLink.embeds({ pageId: doc.id, decisionIds: [proposed.id, old.id, deleted.id, foreign.id, unknown] });
  assert.deepEqual(cards.map((card) => card.id), [proposed.id, old.id, deleted.id, foreign.id, unknown]);
  const [live, superseded, ...missing] = cards;
  assert.equal(live.state, "ok");
  assert.equal(live.type, "GENERAL");
  assert.equal(live.status, "PROPOSED");
  assert.equal(live.outcome, null, "a proposal's draft outcome stays on its record");
  assert.deepEqual(live.owner, { id: t.sam.id, label: "Sam Okoro" });
  assert.deepEqual(live.reviews, { approved: 1, requested: 2 });
  assert.equal(new Date(live.revisitAt).toISOString(), "2027-04-03T00:00:00.000Z");
  assert.equal(superseded.status, "SUPERSEDED");
  assert.equal(superseded.outcome, "Mondays");
  assert.deepEqual(superseded.supersededBy, { id: replacement.id, question: "Ship on Thursdays?" });
  assert.equal(superseded.reviews, null);
  // Deleted, foreign and unknown decisions all read "This decision was deleted"; nothing leaks across workspaces.
  for (const card of missing) {
    assert.equal(card.state, "deleted");
    assert.equal(card.question, null);
  }
  // Only readers of the page may ask.
  const mine = await page(t, t.ada, { access: "PRIVATE" });
  await expectCode(api(t.sam.id).pageLink.embeds({ pageId: mine.id, decisionIds: [proposed.id] }), "NOT_FOUND");
  await expectCode(api(t.sam.id).pageLink.embeds({ pageId: doc.id, decisionIds: [proposed.id, proposed.id] }), "BAD_REQUEST");
});

// ---------------------------------------------------------------------------
// A decision's Pages (FR-32, NFR-2)
// ---------------------------------------------------------------------------

test("a decision's Pages show its readable source and the pages mentioning it, hiding private ones", async () => {
  const t = await team();
  const diary = await page(t, t.ada, { title: "Salary bands", access: "PRIVATE" });
  await write(diary, t.ada, paragraph("s1", text("Raise the floor")));
  const created = await api(t.ada.id).decision.create(proposal(t, { question: "Raise the salary floor?", sourcePageId: diary.id, sourcePageBlockId: "s1", sourceQuote: "Raise the floor" }));
  await derivePage(diary.id, { force: true });
  const sync = await page(t, t.sam, { title: "Weekly sync" });
  await write(sync, t.sam, paragraph("w1", text("Waiting on "), chip(created.id)));
  const notes = await page(t, t.ada, { title: "Private notes", access: "PRIVATE" });
  await write(notes, t.ada, embed("n1", created.id));
  const binned = await page(t, t.sam, { title: "Old plan" });
  await write(binned, t.sam, embed("o1", created.id));
  await prisma.page.update({ where: { id: binned.id }, data: { archivedAt: new Date(), archivedById: t.sam.id, archiveRootId: binned.id } });

  const forSam = await api(t.sam.id).pageLink.forDecision({ workspaceId: t.ws.id, decisionId: created.id });
  assert.equal(forSam.source, null);
  assert.equal(forSam.sourceHidden, true, "From a private page");
  assert.deepEqual(forSam.mentionedIn.map((item) => [item.title, item.blockId]), [["Weekly sync", "w1"]]);

  const forAda = await api(t.ada.id).pageLink.forDecision({ workspaceId: t.ws.id, decisionId: created.id });
  assert.deepEqual(forAda.source, { pageId: diary.id, title: "Salary bands", icon: null, blockId: "s1" });
  assert.equal(forAda.sourceHidden, false);
  // The source page is shown once, as the source, not again under "Mentioned in".
  assert.deepEqual(forAda.mentionedIn.map((item) => item.title).sort(), ["Private notes", "Weekly sync"]);

  // Outsiders, other workspaces and deleted decisions answer NOT_FOUND.
  await expectCode(api(t.outsider.id).pageLink.forDecision({ workspaceId: t.ws.id, decisionId: created.id }), "NOT_FOUND");
  await expectCode(api(t.sam.id).pageLink.forDecision({ workspaceId: t.other.id, decisionId: created.id }), "NOT_FOUND");
  await prisma.decision.update({ where: { id: created.id }, data: { deletedAt: new Date() } });
  await expectCode(api(t.sam.id).pageLink.forDecision({ workspaceId: t.ws.id, decisionId: created.id }), "NOT_FOUND");

  // A source page in the trash is simply not shown (not "private").
  const plan = await page(t, t.sam, { title: "Plan" });
  await write(plan, t.sam, paragraph("p1", text("Go")));
  const fromPlan = await api(t.sam.id).decision.create(proposal(t, { question: "Go?", sourcePageId: plan.id, sourcePageBlockId: "p1", sourceQuote: "Go" }));
  await prisma.page.update({ where: { id: plan.id }, data: { archivedAt: new Date(), archivedById: t.sam.id, archiveRootId: plan.id } });
  const trashed = await api(t.ada.id).pageLink.forDecision({ workspaceId: t.ws.id, decisionId: fromPlan.id });
  assert.deepEqual({ source: trashed.source, sourceHidden: trashed.sourceHidden }, { source: null, sourceHidden: false });
});
