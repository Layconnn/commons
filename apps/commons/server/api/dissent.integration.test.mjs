import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";

import createJiti from "jiti";

// Signature depth, row 4 (H2 TDD, Test plan): "disagree and commit" in
// reviews and dissent notes against a real database. Covers DISAGREE_COMMIT
// counting as an approval under ALL and AT_LEAST and needing a reason (FR-9),
// the agreed and disagreed lists (FR-10), one dissent note per member on a
// finalized or superseded decision and the owner's notice (FR-11, FR-40),
// edits keeping earlier versions and withdrawal (FR-12, NFR-2), one activity
// event per change (FR-39), and who may do what (NFR-7).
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
const { planNotificationDeliveries } = jiti("../services/notification.service.ts");
// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
// Notifications are captured instead of queued.
const { notificationQueue } = jiti("../queue/notification.queue.ts");
const queued = [];
notificationQueue.add = async (_name, payload, options) => { queued.push(payload); return { id: options.jobId }; };
const noticesFor = (decision) => queued.filter((event) => event.kind === "decision_review" && event.decisionId === decision.id && event.type === "DISSENT_ADDED");

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];

function api(user) {
  return appRouter.createCaller({
    user: { id: user.id }, requestId: `dissent-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `dissent_${unique}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function workspace(owner, members) {
  const ws = await prisma.workspace.create({ data: { name: `WS ${suffix().slice(0, 6)}`, slug: `dissent-${suffix()}`, ownerId: owner.id } });
  await prisma.workspaceMember.createMany({ data: [
    { workspaceId: ws.id, userId: owner.id, role: "OWNER" },
    ...members.map(([member, role]) => ({ workspaceId: ws.id, userId: member.id, role })),
  ] });
  return ws;
}

const record = (ws, author, extra = {}) => prisma.decision.create({ data: {
  workspaceId: ws.id, createdById: author.id, createdByLabel: author.name, ownerId: author.id,
  question: `Offer a free plan ${suffix().slice(0, 6)}`, sourceDiscussionTitle: "Source",
  outcome: "Yes", rationale: "Growth", idempotencyKey: suffix(), ...extra,
} });
const decided = (ws, author, extra = {}) => record(ws, author, { status: "DECIDED", decidedAt: new Date(), ...extra });

const ids = (ws, decision) => ({ workspaceId: ws.id, decisionId: decision.id });
const DISSENT_KINDS = ["DECISION_DISSENT_RECORDED", "DECISION_DISSENT_EDITED", "DECISION_DISSENT_WITHDRAWN"];
const dissentEvents = (decision) => prisma.activityEvent.findMany({ where: { subjectId: decision.id, kind: { in: DISSENT_KINDS } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
const BODY = "We should wait for the pricing survey first.";

async function rejects(promise, code, message) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (message) assert.equal(error.message, message);
    return true;
  });
}

after(async () => {
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

// ---------------------------------------------------------------------------
// Disagree and commit (FR-9, FR-10)
// ---------------------------------------------------------------------------

test("disagree and commit needs a 10 character reason and counts as an approval under ALL", async () => {
  const [owner, sam, maya, lee] = await Promise.all([user("Olu"), user("Sam"), user("Maya"), user("Lee")]);
  const ws = await workspace(owner, [[sam, "MEMBER"], [maya, "MEMBER"], [lee, "MEMBER"]]);
  const decision = await record(ws, sam);
  await api(sam).decisionReview.request({ ...ids(ws, decision), reviewerIds: [maya.id, lee.id] });

  await rejects(api(maya).decisionReview.respond({ ...ids(ws, decision), expectedVersion: 1, response: "DISAGREE_COMMIT" }), "BAD_REQUEST");
  await rejects(api(maya).decisionReview.respond({ ...ids(ws, decision), expectedVersion: 1, response: "DISAGREE_COMMIT", note: "Too soon" }), "BAD_REQUEST");
  // The database refuses a reasonless one too (the migration's CHECK).
  await assert.rejects(prisma.decisionReview.updateMany({ where: { decisionId: decision.id, reviewerId: maya.id }, data: { state: "DISAGREE_COMMIT", note: null } }));

  await api(maya).decisionReview.respond({ ...ids(ws, decision), expectedVersion: 1, response: "DISAGREE_COMMIT", note: "Pricing should wait a quarter." });
  const view = await api(lee).decisionReview.respond({ ...ids(ws, decision), expectedVersion: 1, response: "APPROVED" });
  assert.deepEqual(
    { approved: view.summary.approved, disagreed: view.summary.disagreed, needed: view.summary.needed, met: view.summary.met },
    { approved: 2, disagreed: 1, needed: 2, met: true },
  );
  // FR-10: both lists, with the reason, from the reviews.
  const mayas = view.reviews.find((review) => review.reviewerId === maya.id);
  assert.deepEqual([mayas.state, mayas.note], ["DISAGREE_COMMIT", "Pricing should wait a quarter."]);
  const event = await prisma.activityEvent.findFirst({ where: { subjectId: decision.id, kind: "DECISION_REVIEW_RESPONDED", actorUserId: maya.id } });
  assert.equal(event.summary.response, "DISAGREE_COMMIT");
  assert.equal(event.summary.note, "Pricing should wait a quarter.");
  const notice = queued.find((item) => item.kind === "decision_review" && item.decisionId === decision.id && item.type === "REVIEW_RESPONDED" && item.actorUserId === maya.id);
  assert.match(notice.message, /disagreed with but committed to/);

  // The rule is met, so a manager finalizes without an override, and the
  // lists stay readable afterwards.
  const finalized = await api(owner).decision.finalize({ ...ids(ws, decision), expectedVersion: 1 });
  assert.equal(finalized.status, "DECIDED");
  const afterFinalize = await api(lee).decisionReview.list(ids(ws, decision));
  assert.deepEqual(afterFinalize.reviews.map((review) => review.state).sort(), ["APPROVED", "DISAGREE_COMMIT"]);
});

test("disagree and commit counts toward at least N, and an edit asks it again", async () => {
  const [owner, sam, maya, lee, kim] = await Promise.all([user("Olu"), user("Sam"), user("Maya"), user("Lee"), user("Kim")]);
  const ws = await workspace(owner, [[sam, "MEMBER"], [maya, "MEMBER"], [lee, "MEMBER"], [kim, "MEMBER"]]);
  const decision = await record(ws, sam);
  await api(sam).decisionReview.request({ ...ids(ws, decision), reviewerIds: [maya.id, lee.id, kim.id], rule: { rule: "AT_LEAST", requiredApprovals: 2 } });
  await api(maya).decisionReview.respond({ ...ids(ws, decision), expectedVersion: 1, response: "DISAGREE_COMMIT", note: "Not convinced, but go ahead." });
  await api(kim).decisionReview.respond({ ...ids(ws, decision), expectedVersion: 1, response: "OBJECTED", note: "Too cheap." });
  let view = await api(lee).decisionReview.respond({ ...ids(ws, decision), expectedVersion: 1, response: "DISAGREE_COMMIT", note: "Same doubts as Maya here." });
  assert.deepEqual([view.summary.approved, view.summary.disagreed, view.summary.objected, view.summary.met], [2, 2, 1, true]);

  // Changing what the proposal says resets disagree and commit like any answer.
  await api(sam).decision.edit({ ...ids(ws, decision), expectedVersion: 1, outcome: "Yes, for teams under three" });
  view = await api(sam).decisionReview.list(ids(ws, decision));
  assert.deepEqual(view.reviews.map((review) => review.state), ["PENDING", "PENDING", "PENDING"]);
  assert.equal(view.summary.met, false);
});

// ---------------------------------------------------------------------------
// Dissent notes (FR-11, FR-12)
// ---------------------------------------------------------------------------

test("any member records one dissent note on a finalized decision; the owner is told", async () => {
  const [owner, sam, maya, outsider] = await Promise.all([user("Olu"), user("Sam"), user("Maya"), user("Out")]);
  const ws = await workspace(owner, [[sam, "MEMBER"], [maya, "MEMBER"]]);
  const elsewhere = await workspace(outsider, []);
  const decision = await decided(ws, sam);

  const before = await api(maya).dissent.list(ids(ws, decision));
  assert.deepEqual([before.notes.length, before.viewer.canRecord], [0, true]);

  const view = await api(maya).dissent.record({ ...ids(ws, decision), body: `  ${BODY}  ` });
  assert.equal(view.notes.length, 1);
  assert.deepEqual(
    { author: view.notes[0].authorLabel, body: view.notes[0].body, mine: view.notes[0].mine, edited: view.notes[0].edited },
    { author: "Maya", body: BODY, mine: true, edited: false },
  );
  assert.deepEqual(view.viewer, { canRecord: false, mineId: view.notes[0].id });

  // A second note by the same member is refused with the FRD's words.
  await rejects(api(maya).dissent.record({ ...ids(ws, decision), body: "And another thing to say." }), "CONFLICT", "You've already recorded dissent here. Edit it instead.");
  // Two quick saves by one member make one note.
  const lee = await user("Lee");
  await prisma.workspaceMember.create({ data: { workspaceId: ws.id, userId: lee.id, role: "MEMBER" } });
  const results = await Promise.allSettled([
    api(lee).dissent.record({ ...ids(ws, decision), body: "First quick save of my note." }),
    api(lee).dissent.record({ ...ids(ws, decision), body: "Second quick save of my note." }),
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(await prisma.decisionDissent.count({ where: { decisionId: decision.id, authorId: lee.id } }), 1);

  // Others see it, not as theirs; outsiders and other workspaces see nothing.
  const asOwner = await api(owner).dissent.list(ids(ws, decision));
  assert.deepEqual(asOwner.notes.map((note) => [note.authorLabel, note.mine]), [["Maya", false], ["Lee", false]]);
  await rejects(api(outsider).dissent.list(ids(ws, decision)), "NOT_FOUND");
  await rejects(api(outsider).dissent.record({ ...ids(ws, decision), body: BODY }), "NOT_FOUND");
  await rejects(api(outsider).dissent.record({ workspaceId: elsewhere.id, decisionId: decision.id, body: BODY }), "NOT_FOUND");

  // One event per note, and the owner (Sam) is told; never the writer.
  assert.deepEqual((await dissentEvents(decision)).map((event) => event.kind), ["DECISION_DISSENT_RECORDED", "DECISION_DISSENT_RECORDED"]);
  const notices = noticesFor(decision);
  assert.deepEqual(notices.map((notice) => notice.recipientUserIds), [[sam.id], [sam.id]]);
  assert.match(notices[0].message, /^Maya recorded dissent on “Offer a free plan/);
  const deliveries = await planNotificationDeliveries(notices[0]);
  assert.deepEqual(deliveries.map((delivery) => [delivery.recipientUserId, delivery.type, delivery.metadata.decisionId]), [[sam.id, "DISSENT_ADDED", decision.id]]);
});

test("proposals take no dissent; superseded decisions do; the owner writing dissent is not notified", async () => {
  const [owner, sam, maya] = await Promise.all([user("Olu"), user("Sam"), user("Maya")]);
  const ws = await workspace(owner, [[sam, "MEMBER"], [maya, "MEMBER"]]);
  const proposal = await record(ws, sam);
  await rejects(api(maya).dissent.record({ ...ids(ws, proposal), body: BODY }), "CONFLICT", "Use a review to disagree before it's finalized.");
  assert.equal((await api(maya).dissent.list(ids(ws, proposal))).viewer.canRecord, false);

  const replaced = await decided(ws, sam, { status: "SUPERSEDED" });
  await api(sam).dissent.record({ ...ids(ws, replaced), body: "I owned this and still think it was wrong." });
  assert.equal(noticesFor(replaced).length, 0, "the owner is not told about their own note");
  // Deleted decisions take none.
  const deleted = await decided(ws, sam, { deletedAt: new Date() });
  await rejects(api(maya).dissent.record({ ...ids(ws, deleted), body: BODY }), "NOT_FOUND");
});

test("the author edits a note keeping earlier versions, and withdraws it; nobody else can", async () => {
  const [owner, sam, maya] = await Promise.all([user("Olu"), user("Sam"), user("Maya")]);
  const ws = await workspace(owner, [[sam, "MEMBER"], [maya, "MEMBER"]]);
  const decision = await decided(ws, sam);
  const { notes: [note] } = await api(maya).dissent.record({ ...ids(ws, decision), body: BODY });
  const target = { ...ids(ws, decision), dissentId: note.id };

  // Only the author, managers included (FRD Permissions: "own dissent").
  await rejects(api(owner).dissent.edit({ ...target, body: "A manager rewriting it." }), "FORBIDDEN");
  await rejects(api(sam).dissent.withdraw(target), "FORBIDDEN");
  await rejects(api(maya).dissent.edit({ ...target, body: "short" }), "BAD_REQUEST");

  let view = await api(maya).dissent.edit({ ...target, body: "We should wait for the full pricing survey." });
  assert.deepEqual([view.notes[0].body, view.notes[0].edited, view.notes[0].editCount], ["We should wait for the full pricing survey.", true, 1]);
  // Saving the same text again records nothing.
  await api(maya).dissent.edit({ ...target, body: "We should wait for the full pricing survey." });
  await api(maya).dissent.edit({ ...target, body: "We should wait for the full pricing survey and churn data." });

  const history = await api(sam).dissent.history(target);
  assert.equal(history.current.body, "We should wait for the full pricing survey and churn data.");
  assert.deepEqual(history.earlier.map((version) => version.body), ["We should wait for the full pricing survey.", BODY]);

  view = await api(maya).dissent.withdraw(target);
  assert.deepEqual([view.notes.length, view.viewer.canRecord], [0, true]);
  // Withdrawing again records nothing; a withdrawn note cannot be edited or read.
  await api(maya).dissent.withdraw(target);
  await rejects(api(maya).dissent.edit({ ...target, body: "Editing a withdrawn note." }), "NOT_FOUND");
  await rejects(api(sam).dissent.history(target), "NOT_FOUND");
  assert.deepEqual((await dissentEvents(decision)).map((event) => event.kind), [
    "DECISION_DISSENT_RECORDED", "DECISION_DISSENT_EDITED", "DECISION_DISSENT_EDITED", "DECISION_DISSENT_WITHDRAWN",
  ]);
  // The withdrawal shows in the workspace activity feed (FR-12, FR-39).
  const feed = await api(owner).activity.listByWorkspace({ workspaceId: ws.id, filter: "decisions" });
  assert.ok(feed.items.some((item) => item.kind === "DECISION_DISSENT_WITHDRAWN" && item.subjectId === decision.id));

  // Recording again starts a fresh note; the earlier texts stay stored but
  // are not shown as its history.
  view = await api(maya).dissent.record({ ...ids(ws, decision), body: "Recording it again with new reasons." });
  assert.deepEqual([view.notes.length, view.notes[0].id, view.notes[0].edited], [1, note.id, false]);
  assert.deepEqual((await api(sam).dissent.history(target)).earlier, []);
  assert.equal(await prisma.decisionDissentRevision.count({ where: { dissentId: note.id } }), 3, "every earlier text is kept (NFR-2)");
});

test("a removed member can no longer change their note, and the note stays", async () => {
  const [owner, sam, maya] = await Promise.all([user("Olu"), user("Sam"), user("Maya")]);
  const ws = await workspace(owner, [[sam, "MEMBER"], [maya, "MEMBER"]]);
  const decision = await decided(ws, sam);
  const { notes: [note] } = await api(maya).dissent.record({ ...ids(ws, decision), body: BODY });
  await prisma.workspaceMember.delete({ where: { workspaceId_userId: { workspaceId: ws.id, userId: maya.id } } });
  await rejects(api(maya).dissent.edit({ ...ids(ws, decision), dissentId: note.id, body: "Edited after leaving." }), "NOT_FOUND");
  await rejects(api(maya).dissent.withdraw({ ...ids(ws, decision), dissentId: note.id }), "NOT_FOUND");
  assert.deepEqual((await api(sam).dissent.list(ids(ws, decision))).notes.map((item) => item.body), [BODY]);
  // A note is not part of what the decision says: no new version or revision.
  const current = await prisma.decision.findUniqueOrThrow({ where: { id: decision.id }, select: { version: true } });
  assert.equal(current.version, 1);
});

test("the database keeps dissent bodies between 10 and 2,000 characters", async () => {
  const [owner, sam] = await Promise.all([user("Olu"), user("Sam")]);
  const ws = await workspace(owner, [[sam, "MEMBER"]]);
  const decision = await decided(ws, sam);
  await assert.rejects(prisma.decisionDissent.create({ data: { workspaceId: ws.id, decisionId: decision.id, authorId: sam.id, authorLabel: "Sam", body: "short" } }));
  await assert.rejects(prisma.decisionDissent.create({ data: { workspaceId: ws.id, decisionId: decision.id, authorId: sam.id, authorLabel: "Sam", body: "x".repeat(2001) } }));
  await rejects(api(sam).dissent.record({ ...ids(ws, decision), body: "x".repeat(2001) }), "BAD_REQUEST");
});
