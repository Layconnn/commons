import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Meeting notes, row 11 (H4 TDD, test plan; FRD F14, FR-64 to FR-69, NFR-2,
// NFR-7) against a real database: detection of decision lines, attendees and
// action items through the meeting panel; propose all is idempotent (pressed
// twice, even at once, each line becomes one proposal with the page as its
// source) and asks member attendees to review; "Follow-up for" is stored in
// the page content and listed on the decision; the assignment notification
// is planned once and only for readers; "Needs you" rules; and Done from
// outside the editor ticks the to-do in the page for an open second copy.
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
const { loadDoc, createDocFromJson } = jiti("../pages/doc-store.ts");
const { derivePage, setDeriveSchedulerForTests } = jiti("../pages/derive.ts");
const { planPageTasks } = jiti("../services/page-notifications/tasks.ts");
const { docToJson } = jiti("../../lib/pages/schema/index.ts");
const { fromBase64 } = jiti("../../lib/pages/base64.ts");

// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
const queued = [];
notificationQueue.add = async (name, payload, options) => { queued.push({ name, payload }); return { id: options.jobId }; };

// Notices and page channel messages, as the live driver would send them.
const sent = [];
const docMessages = [];
setLiveDriverForTests({
  name: "local",
  publish: async (batches) => { sent.push(...batches); },
  revokeUser: async () => undefined,
  publishDoc: async (channel, name, data) => { docMessages.push({ channel, name, message: JSON.parse(data) }); },
});
// Derives scheduled after pushes are collected, not run; the services under
// test derive inline where they need the projection at once.
setDeriveSchedulerForTests(() => undefined);
beforeEach(() => { sent.length = 0; docMessages.length = 0; queued.length = 0; });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const DAY = 24 * 60 * 60 * 1000;

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `meet-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `mt_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team() {
  const [owner, ada, sam, lee, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Lee Park", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Meetings", slug: `mt-${suffix().slice(0, 20)}` });
  for (const member of [ada, sam, lee]) await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: member.id, role: "MEMBER" });
  return { ws, owner, ada, sam, lee, outsider };
}

let positionCounter = 100;
// Pages written directly with content (row 2 creates pages, row 3 edits them);
// derive then projects the to-dos, as it does after a browser's push.
async function page(t, creator, content, extra = {}) {
  positionCounter += 1;
  const created = await prisma.page.create({
    data: {
      workspaceId: t.ws.id, position: String(positionCounter), title: extra.title ?? "Launch sync", createdById: creator.id, createdByLabel: creator.name,
      ownerId: creator.id, docState: Buffer.from(createDocFromJson({ type: "doc", content })), ...extra,
    },
  });
  await withLiveChanges(() => derivePage(created.id, { force: true }));
  return created;
}

async function expectCode(promise, code, pattern) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

const text = (value) => ({ type: "text", text: value });
const mention = (who) => ({ type: "mention", attrs: { id: who.id, label: who.name } });
const date = (day) => ({ type: "dateChip", attrs: { date: day } });
const paragraph = (blockId, ...content) => ({ type: "paragraph", attrs: { blockId }, content });
const heading = (blockId, value) => ({ type: "heading", attrs: { blockId, level: 2 }, content: [text(value)] });
const draft = (blockId, value) => ({ type: "decisionDraft", attrs: { blockId }, content: [text(value)] });
const todo = (blockId, ...content) => ({ type: "taskItem", attrs: { blockId, checked: false }, content: [paragraph(`${blockId}-line`, ...content)] });
const todos = (blockId, ...items) => ({ type: "taskList", attrs: { blockId }, content: items });
const isoDay = (offset) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
const contentOf = async (pageId) => docToJson((await loadDoc(prisma, pageId)).doc);
const findNode = (json, blockId) => {
  if (json.attrs?.blockId === blockId) return json;
  for (const child of json.content ?? []) {
    const found = findNode(child, blockId);
    if (found) return found;
  }
  return null;
};

// The meeting notes template's shape (FR-64), filled in.
function notes(t) {
  return [
    heading("h-att", "Attendees"),
    paragraph("att", mention(t.ada), text(" "), mention(t.sam), text(" "), mention(t.outsider)),
    heading("h-notes", "Notes"),
    paragraph("n1", text("Decided: move the launch to Monday")),
    paragraph("n2", text("We talked about the venue")),
    heading("h-dec", "Decisions"),
    draft("d1", "Hire two designers"),
    heading("h-act", "Action items"),
    todos("tl", todo("t1", mention(t.sam), text(" book the venue "), date(isoDay(-1))), todo("t2", text("Write the brief")), todo("t3", mention(t.ada), text(" send the memo"))),
  ];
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

test("the panel reads decision lines, member attendees and action items with owners (FR-64, FR-65, FR-67)", async () => {
  const t = await team();
  const doc = await page(t, t.ada, notes(t));
  const items = await api(t.lee.id).meeting.items({ pageId: doc.id });
  assert.deepEqual(items.decisionLines.map((line) => [line.blockId, line.source, line.question, line.proposedDecisionId]), [
    ["n1", "prefix", "move the launch to Monday", null],
    ["d1", "block", "Hire two designers", null],
  ]);
  // The outsider is mentioned but is not a member, so is not an attendee.
  assert.deepEqual(items.attendees.map((attendee) => attendee.label), ["Ada Lovelace", "Sam Okoro"]);
  assert.deepEqual(items.actionItems.map((item) => [item.blockId, item.assignee?.label ?? "No owner", item.dueOn ? item.dueOn.toISOString().slice(0, 10) : null]), [
    ["t1", "Sam Okoro", isoDay(-1)],
    ["t2", "No owner", null],
    ["t3", "Ada Lovelace", null],
  ]);
  // Lee is a member of a Workspace page, so an editor: he may tick any item.
  assert.ok(items.actionItems.every((item) => item.can.tick));
  assert.deepEqual(items.decisions, []);

  // Someone outside the workspace learns nothing (NFR-7).
  await expectCode(api(t.outsider.id).meeting.items({ pageId: doc.id }), "NOT_FOUND");
});

test("propose all is idempotent, sources each line to the page and asks member attendees to review (FR-66)", async () => {
  const t = await team();
  const doc = await page(t, t.ada, notes(t), { access: "LOCKED" });
  const key = `notes-${suffix()}`;
  // Pressed twice at once by Lee, a reader of this Locked page (any reader may propose).
  const [first, second] = await withLiveChanges(() => Promise.all([
    api(t.lee.id).meeting.propose({ pageId: doc.id, blockIds: ["n1", "d1", "n2"], reviewerIds: [t.sam.id, t.ada.id, t.outsider.id, t.lee.id], idempotencyKey: key }),
    api(t.lee.id).meeting.propose({ pageId: doc.id, blockIds: ["n1", "d1", "n2"], reviewerIds: [t.sam.id, t.ada.id], idempotencyKey: key }),
  ]));
  assert.ok(first.skipped.includes("n2") && second.skipped.includes("n2"), "a line that is not a decision line is skipped");
  const decisions = await prisma.decision.findMany({ where: { sourcePageId: doc.id }, orderBy: { createdAt: "asc" }, include: { reviews: true } });
  assert.equal(decisions.length, 2, "each line once");
  assert.deepEqual(new Set([...first.created, ...second.created].map((made) => made.decisionId)), new Set(decisions.map((decision) => decision.id)));
  const byBlock = new Map(decisions.map((decision) => [decision.sourcePageBlockId, decision]));
  assert.equal(byBlock.get("n1").question, "move the launch to Monday");
  assert.equal(byBlock.get("n1").sourceQuote, "Decided: move the launch to Monday");
  assert.equal(byBlock.get("d1").question, "Hire two designers");
  assert.equal(byBlock.get("d1").sourceDiscussionTitle, "Launch sync");
  // Reviews only from attendees who are members, never the proposer.
  for (const decision of decisions) {
    assert.deepEqual(decision.reviews.filter((review) => review.state === "PENDING").map((review) => review.reviewerId).sort(), [t.ada.id, t.sam.id].sort());
  }
  const events = await prisma.activityEvent.findMany({ where: { workspaceId: t.ws.id, kind: "DECISION_PROPOSED_FROM_PAGE" } });
  assert.equal(events.length, 2);
  assert.ok(published().some((notice) => notice.k === "page.content" && notice.g === doc.id));

  // Pressed again later with a new key: both lines are proposed already.
  const again = await api(t.sam.id).meeting.propose({ pageId: doc.id, blockIds: ["n1", "d1"], reviewerIds: [], idempotencyKey: `notes-${suffix()}` });
  assert.deepEqual(again, { created: [], skipped: ["n1", "d1"] });
  assert.equal(await prisma.decision.count({ where: { sourcePageId: doc.id } }), 2);
  const items = await api(t.lee.id).meeting.items({ pageId: doc.id });
  assert.deepEqual(items.decisionLines.map((line) => line.proposedDecisionId), [byBlock.get("n1").id, byBlock.get("d1").id]);
  assert.deepEqual(items.decisions.map((decision) => decision.id).sort(), decisions.map((decision) => decision.id).sort());
});

test("follow-up for a decision is stored in the page and listed on the decision, for editors only (FR-68)", async () => {
  const t = await team();
  const doc = await page(t, t.ada, notes(t));
  const { created } = await api(t.ada.id).meeting.propose({ pageId: doc.id, blockIds: ["d1"], reviewerIds: [], idempotencyKey: `notes-${suffix()}` });
  const decisionId = created[0].decisionId;
  const other = await page(t, t.ada, [paragraph("x", text("Agreed: elsewhere"))]);
  const elsewhere = await api(t.ada.id).meeting.propose({ pageId: other.id, blockIds: ["x"], reviewerIds: [], idempotencyKey: `notes-${suffix()}` });

  sent.length = 0;
  docMessages.length = 0;
  await withLiveChanges(() => api(t.lee.id).meeting.setFollowUp({ pageId: doc.id, blockId: "t1", decisionId }));
  assert.equal(findNode(await contentOf(doc.id), "t1").attrs.decisionId, decisionId, "stored on the to-do in the page content");
  assert.ok(docMessages.some((message) => message.channel === `doc:${doc.id}`), "relayed to open copies");
  assert.ok(published().some((notice) => notice.k === "page.content" && notice.g === doc.id));
  assert.ok(published().some((notice) => notice.k === "page.tasks" && notice.u === t.sam.id && notice.s === "p"), "the owner's lists refresh");

  const followUps = await api(t.sam.id).pageTask.forDecision({ workspaceId: t.ws.id, decisionId });
  assert.deepEqual(followUps.map((item) => [item.blockId, item.assignee.label, item.checked, item.decision.id]), [["t1", "Sam Okoro", false, decisionId]]);

  // Only a decision from this page; only to-dos; only editors.
  await expectCode(api(t.lee.id).meeting.setFollowUp({ pageId: doc.id, blockId: "t2", decisionId: elsewhere.created[0].decisionId }), "BAD_REQUEST");
  await expectCode(api(t.lee.id).meeting.setFollowUp({ pageId: doc.id, blockId: "n2", decisionId }), "NOT_FOUND");
  await prisma.page.update({ where: { id: doc.id }, data: { access: "LOCKED" } });
  await expectCode(api(t.lee.id).meeting.setFollowUp({ pageId: doc.id, blockId: "t2", decisionId }), "FORBIDDEN");

  // Clearing it removes it from the decision.
  await api(t.ada.id).meeting.setFollowUp({ pageId: doc.id, blockId: "t1", decisionId: null });
  assert.deepEqual(await api(t.sam.id).pageTask.forDecision({ workspaceId: t.ws.id, decisionId }), []);
});

test("assignment is announced once to owners who can read the page, never for self-assignment (FR-69)", async () => {
  const t = await team();
  const doc = await page(t, t.ada, notes(t), { lastEditedById: t.ada.id });
  const fanout = queued.filter((job) => job.name === "fanout" && job.payload.kind === "page_tasks_assigned");
  assert.equal(fanout.length, 1);
  const event = fanout[0].payload;
  assert.deepEqual(event.tasks.map((task) => task.assigneeId).sort(), [t.ada.id, t.sam.id].sort());

  const deliveries = await planPageTasks(event);
  assert.deepEqual(deliveries.map((delivery) => [delivery.recipientUserId, delivery.type]), [[t.sam.id, "PAGE_TASK_ASSIGNED"]]);
  const samTask = await prisma.pageTask.findFirst({ where: { pageId: doc.id, blockId: "t1" } });
  assert.equal(deliveries[0].dedupeKey, `page-task:${samTask.id}:${t.sam.id}`);
  assert.equal(deliveries[0].pageId, doc.id);
  assert.match(deliveries[0].message, /Ada Lovelace assigned you an action item in “Launch sync”/);

  // Deriving again sends nothing new.
  queued.length = 0;
  await derivePage(doc.id, { force: true });
  assert.equal(queued.filter((job) => job.payload?.kind === "page_tasks_assigned").length, 0);

  // A private page: Sam cannot read it, so he is not told, and no notice reaches him.
  sent.length = 0;
  const secret = await page(t, t.ada, [todos("pl", todo("p1", mention(t.sam), text(" secret thing")))], { access: "PRIVATE", lastEditedById: t.ada.id });
  const privateEvent = queued.find((job) => job.payload?.kind === "page_tasks_assigned" && job.payload.pageId === secret.id);
  assert.ok(privateEvent);
  assert.deepEqual(await planPageTasks(privateEvent.payload), []);
  assert.ok(!published().some((notice) => notice.u === t.sam.id || notice.channel === `ws:${t.ws.id}`), "nothing about a private page reaches Sam or the workspace");
  assert.ok(!(await api(t.sam.id).pageTask.mine({})).some((item) => item.pageId === secret.id));
  await expectCode(api(t.sam.id).meeting.items({ pageId: secret.id }), "NOT_FOUND");
});

test("Needs you lists due and unseen items; Done ticks the to-do in the page for an open copy (FR-69)", async () => {
  const t = await team();
  const doc = await page(t, t.ada, [
    ...notes(t),
    todos("tl2", todo("t4", mention(t.sam), text(" later thing "), date(isoDay(5)))),
  ], { access: "LOCKED" });
  const needs = async () => (await api(t.sam.id).home.needsYou({ all: true })).items.filter((item) => item.kind === "PAGE_TASK");

  // New and unseen: both of Sam's items, the overdue one first.
  assert.deepEqual((await needs()).map((item) => item.blockId), ["t1", "t4"]);
  const mine = await api(t.sam.id).pageTask.mine({});
  assert.deepEqual(mine.map((item) => item.blockId), ["t1", "t4"]);
  // Opening My action items counts as seeing them: only the overdue one stays.
  const due = await needs();
  assert.equal(due.length, 1);
  const [overdue] = due;
  assert.equal(overdue.taskId, mine[0].id);
  assert.equal(overdue.pageId, doc.id);
  assert.equal(overdue.discussionId, null);
  assert.match(overdue.excerpt, /book the venue .* · Overdue/);

  // Ada has the page open; Sam (its owner, only a reader of this Locked page) ticks it from Needs you.
  const session = await api(t.ada.id).pageDoc.session({ pageId: doc.id });
  const copy = new Y.Doc();
  Y.applyUpdate(copy, fromBase64(session.state), "remote");
  const ticked = await withLiveChanges(() => api(t.sam.id).pageTask.setDone({ taskId: overdue.taskId, done: true }));
  assert.equal(ticked.checked, true);
  assert.ok(docMessages.some((message) => message.channel === `doc:${doc.id}` && message.message.t === "u"), "the tick is relayed on the page channel");
  const pulled = await api(t.ada.id).pageDoc.pull({ pageId: doc.id, after: session.seq });
  if (pulled.kind === "reset") Y.applyUpdate(copy, fromBase64(pulled.state), "remote");
  else for (const item of pulled.updates) Y.applyUpdate(copy, fromBase64(item.update), "remote");
  assert.equal(findNode(docToJson(copy), "t1").attrs.checked, true, "the open copy shows it ticked");
  assert.ok(published().some((notice) => notice.k === "page.tasks" && notice.u === t.sam.id && notice.s === "p"));
  assert.deepEqual(await needs(), []);
  assert.deepEqual((await api(t.sam.id).pageTask.mine({})).map((item) => item.blockId), ["t4"]);
  assert.deepEqual((await api(t.sam.id).pageTask.mine({ includeDone: true })).map((item) => [item.blockId, item.checked]), [["t4", false], ["t1", true]]);

  // Lee is neither its owner nor an editor of the Locked page; outsiders learn nothing.
  await expectCode(api(t.lee.id).pageTask.setDone({ taskId: mine[1].id, done: true }), "FORBIDDEN");
  await expectCode(api(t.outsider.id).pageTask.setDone({ taskId: mine[1].id, done: true }), "NOT_FOUND");
  // The page's owner edits it, so may untick it.
  const unticked = await api(t.ada.id).pageTask.setDone({ taskId: overdue.taskId, done: false });
  assert.equal(unticked.checked, false);
  assert.equal(unticked.can.tick, true);
});
