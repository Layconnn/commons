import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";

import createJiti from "jiti";

// Signature depth, row 5 (H2 TDD, Test plan): revisits, assumptions, outcome
// reviews and reminders against a real database. Covers recording a revisit
// (FR-24) and an outcome (FR-28) with their revisions, rows and activity
// events in one transaction (FR-39, FR-42, NFR-2), permissions per role
// (NFR-7), the reminder job writing exactly one notification per decision
// and date, run twice or at once, in the owner's time zone and levels
// (FR-23, FR-27, FR-40, NFR-6), Needs you items that clear on recording, and
// the digest's Revisits due and Open questions sections (FR-41).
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
const { runDecisionReminders, zoneDay } = jiti("../services/decision-reminders.service.ts");
const { homeService } = jiti("../services/home.service.ts");
const { buildDigest } = jiti("../services/digest/digest.service.ts");
const { renderDigest } = jiti("../services/digest/digest.email.ts");
// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const DAY = 86_400_000;

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `follow-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `follow_${unique}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function fixture() {
  const [manager, owner, creator, other, outsider] = await Promise.all([user("Manager"), user("Owner"), user("Creator"), user("Other"), user("Outsider")]);
  const workspace = await prisma.workspace.create({ data: { name: "Follow-through", slug: `follow-${suffix()}`, ownerId: manager.id } });
  await prisma.workspaceMember.createMany({
    data: [
      { workspaceId: workspace.id, userId: manager.id, role: "OWNER" },
      { workspaceId: workspace.id, userId: owner.id, role: "MEMBER" },
      { workspaceId: workspace.id, userId: creator.id, role: "MEMBER" },
      { workspaceId: workspace.id, userId: other.id, role: "MEMBER" },
    ],
  });
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: manager.id, title: "Storage", body: "Where should the records live?" } });
  return { manager, owner, creator, other, outsider, workspace, discussion };
}

const day = (offset) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
const utcDay = (offset, from = new Date()) => new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()) + offset * DAY);
const ref = (f, decision) => ({ workspaceId: f.workspace.id, decisionId: decision.id });

async function expectCode(promise, code) {
  await assert.rejects(promise, (error) => error.code === code);
}

// A finalized decision (or, with proposal, a proposal) owned by `owner`
// unless overridden, with two assumptions.
async function decided(f, { proposal = false, ...overrides } = {}) {
  const created = await api(f.creator.id).decision.create({
    workspaceId: f.workspace.id, sourceDiscussionId: f.discussion.id, idempotencyKey: randomUUID(),
    question: `Which storage? ${suffix().slice(0, 6)}`, outcome: "Use PostgreSQL", rationale: "Transactions fit",
    ownerId: f.owner.id, ...overrides,
  });
  const withAssumptions = await api(f.creator.id).decisionDetails.setAssumptions({
    ...ref(f, created), expectedVersion: created.version,
    assumptions: [{ text: "Traffic stays under 1,000 writes a second" }, { text: "The team knows SQL" }],
  });
  if (proposal) return withAssumptions;
  await api(f.manager.id).decision.finalize({ ...ref(f, created), expectedVersion: withAssumptions.version });
  return api(f.manager.id).decision.getById(ref(f, created));
}

async function activityKinds(subjectId) {
  return (await prisma.activityEvent.findMany({ where: { subjectId }, orderBy: { createdAt: "asc" }, select: { kind: true } })).map((row) => row.kind);
}

after(async () => {
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  redis.disconnect();
});

test("the owner records a revisit: assumptions, next date, revision, history and one event", async () => {
  const f = await fixture();
  const record = await decided(f);
  const [first, second] = record.assumptions;
  await prisma.decision.update({ where: { id: record.id }, data: { revisitAt: utcDay(-2) } });

  const revisited = await api(f.owner.id).followThrough.recordRevisit({
    ...ref(f, record), expectedVersion: record.version, choice: "KEEP_NEXT", nextAt: day(90),
    assumptions: [{ id: first.id, state: "FAILED", note: "  We doubled  " }, { id: second.id, state: "HOLDING" }],
  });
  assert.equal(revisited.version, record.version + 1);
  assert.equal(revisited.revisitAt.toISOString(), `${day(90)}T00:00:00.000Z`);
  assert.deepEqual(revisited.assumptions.map((item) => [item.state, item.note]), [["FAILED", "We doubled"], ["HOLDING", null]]);
  assert.ok(revisited.assumptions.every((item) => item.checkedAt), "each marked assumption is stamped");

  const revision = await prisma.decisionRevision.findUniqueOrThrow({ where: { decisionId_version: { decisionId: record.id, version: revisited.version } } });
  assert.equal(revision.action, "EDIT");
  assert.equal(revision.revisitAt.toISOString(), `${day(90)}T00:00:00.000Z`);
  assert.equal(revision.assumptions[0].state, "FAILED");

  const history = await api(f.other.id).followThrough.history(ref(f, record));
  assert.equal(history.revisits.length, 1);
  assert.equal(history.revisits[0].choice, "KEEP_NEXT");
  assert.equal(history.revisits[0].actorLabel, "Owner");
  assert.equal(history.revisits[0].dueAt.toISOString(), utcDay(-2).toISOString());
  assert.deepEqual(history.revisits[0].assumptions.map((item) => item.state), ["FAILED", "HOLDING"]);
  assert.equal((await activityKinds(record.id)).filter((kind) => kind === "DECISION_REVISITED").length, 1);

  // Keep with no further revisit clears the date; marking it holding again lifts the warning (FR-25).
  const done = await api(f.manager.id).followThrough.recordRevisit({
    ...ref(f, record), expectedVersion: revisited.version, choice: "KEEP_DONE",
    assumptions: [{ id: first.id, state: "HOLDING" }, { id: second.id, state: "HOLDING" }],
  });
  assert.equal(done.revisitAt, null);
  assert.ok(done.assumptions.every((item) => item.state === "HOLDING"));
  assert.equal((await api(f.owner.id).followThrough.history(ref(f, record))).revisits.length, 2);
});

test("revisits are refused for other members, stale versions, changed assumptions and replaced decisions", async () => {
  const f = await fixture();
  const record = await decided(f);
  const marks = record.assumptions.map((item) => ({ id: item.id, state: "HOLDING" }));
  const input = { ...ref(f, record), expectedVersion: record.version, choice: "KEEP_DONE", assumptions: marks };
  // The creator is a steward but not the owner: revisits are the owner's (FRD, Permissions).
  await expectCode(api(f.creator.id).followThrough.recordRevisit(input), "FORBIDDEN");
  await expectCode(api(f.other.id).followThrough.recordRevisit(input), "FORBIDDEN");
  await expectCode(api(f.outsider.id).followThrough.recordRevisit(input), "NOT_FOUND");
  await expectCode(api(f.outsider.id).followThrough.history(ref(f, record)), "NOT_FOUND");
  await expectCode(api(f.owner.id).followThrough.recordRevisit({ ...input, expectedVersion: record.version - 1 }), "CONFLICT");
  await expectCode(api(f.owner.id).followThrough.recordRevisit({ ...input, assumptions: marks.slice(0, 1) }), "CONFLICT");
  await expectCode(api(f.owner.id).followThrough.recordRevisit({ ...input, choice: "KEEP_NEXT", nextAt: day(-3) }), "BAD_REQUEST");
  // KEEP_NEXT needs a date (validator).
  await expectCode(api(f.owner.id).followThrough.recordRevisit({ ...input, choice: "KEEP_NEXT" }), "BAD_REQUEST");
  assert.equal((await prisma.decisionRevisit.count({ where: { decisionId: record.id } })), 0, "refused revisits leave nothing");

  // A proposal can be revisited but not superseded.
  const proposal = await decided(f, { proposal: true });
  await expectCode(api(f.owner.id).followThrough.recordRevisit({
    ...ref(f, proposal), expectedVersion: proposal.version, choice: "SUPERSEDE",
    assumptions: proposal.assumptions.map((item) => ({ id: item.id, state: "HOLDING" })),
  }), "BAD_REQUEST");

  // Supersede clears the date, then the decision is replaced and refuses more.
  const recorded = await api(f.owner.id).followThrough.recordRevisit({ ...input, choice: "SUPERSEDE" });
  assert.equal(recorded.revisitAt, null);
  const replacement = await decided(f);
  await api(f.manager.id).decision.supersede({
    workspaceId: f.workspace.id, oldDecisionId: record.id, replacementDecisionId: replacement.id,
    expectedOldVersion: recorded.version, expectedReplacementVersion: replacement.version, reason: "Moving to the managed service",
  });
  const replaced = await api(f.owner.id).decision.getById(ref(f, record));
  await expectCode(api(f.manager.id).followThrough.recordRevisit({ ...input, expectedVersion: replaced.version }), "CONFLICT");
});

test("the owner records outcomes: too early moves the review, revisit sets the date, earlier reviews stay", async () => {
  const f = await fixture();
  const record = await decided(f);
  assert.equal(record.outcomeReviewAt.toISOString(), utcDay(90).toISOString());
  const base = { ...ref(f, record) };

  // Too early to tell needs a new date (FR-28).
  await expectCode(api(f.owner.id).followThrough.recordOutcome({ ...base, expectedVersion: record.version, result: "TOO_EARLY", nextStep: "KEEP" }), "BAD_REQUEST");
  const early = await api(f.owner.id).followThrough.recordOutcome({ ...base, expectedVersion: record.version, result: "TOO_EARLY", nextStep: "KEEP", nextAt: day(30), learning: "  Usage is ramping  " });
  assert.equal(early.outcomeReviewAt.toISOString(), `${day(30)}T00:00:00.000Z`);

  const partly = await api(f.manager.id).followThrough.recordOutcome({ ...base, expectedVersion: early.version, result: "PARTLY", nextStep: "REVISIT", nextAt: day(60) });
  assert.equal(partly.outcomeReviewAt, null, "a result clears the review date");
  assert.equal(partly.revisitAt.toISOString(), `${day(60)}T00:00:00.000Z`);

  const history = await api(f.other.id).followThrough.history(base);
  assert.deepEqual(history.outcomes.map((item) => [item.result, item.nextStep, item.learning]), [["PARTLY", "REVISIT", null], ["TOO_EARLY", "KEEP", "Usage is ramping"]]);
  assert.equal((await activityKinds(record.id)).filter((kind) => kind === "DECISION_OUTCOME_REVIEWED").length, 2);
  const revision = await prisma.decisionRevision.findUniqueOrThrow({ where: { decisionId_version: { decisionId: record.id, version: partly.version } } });
  assert.equal(revision.outcomeReviewAt, null);

  // Only the owner or a manager, only on a finalized decision.
  await expectCode(api(f.creator.id).followThrough.recordOutcome({ ...base, expectedVersion: partly.version, result: "WORKED", nextStep: "KEEP" }), "FORBIDDEN");
  const proposal = await decided(f, { proposal: true });
  await expectCode(api(f.owner.id).followThrough.recordOutcome({ ...ref(f, proposal), expectedVersion: proposal.version, result: "WORKED", nextStep: "KEEP" }), "CONFLICT");
  await expectCode(api(f.owner.id).followThrough.recordOutcome({ ...base, expectedVersion: partly.version, result: "WORKED", nextStep: "KEEP", learning: "x".repeat(2001) }), "BAD_REQUEST");
});

test("reminders: exactly once per decision and date, run twice or at once, only for due owners", async () => {
  const f = await fixture();
  const scope = { onlyWorkspaceIds: [f.workspace.id] };
  const now = new Date(utcDay(0).getTime() + 12 * 3_600_000);
  const [revisit, outcome, superseded, ownerless, future] = await Promise.all([decided(f), decided(f), decided(f), decided(f), decided(f)]);
  await prisma.decision.update({ where: { id: revisit.id }, data: { revisitAt: utcDay(-1, now), outcomeReviewAt: null } });
  await prisma.decision.update({ where: { id: outcome.id }, data: { outcomeReviewAt: utcDay(0, now) } });
  await prisma.decision.update({ where: { id: superseded.id }, data: { status: "SUPERSEDED", revisitAt: utcDay(-1, now) } });
  await prisma.decision.update({ where: { id: ownerless.id }, data: { ownerId: null, revisitAt: utcDay(-1, now) } });
  await prisma.decision.update({ where: { id: future.id }, data: { revisitAt: utcDay(5, now) } });

  const first = await runDecisionReminders({ now, ...scope });
  assert.equal(first.created, 2);
  const again = await runDecisionReminders({ now, ...scope });
  assert.equal(again.created, 0, "a second run writes nothing");
  const concurrent = await Promise.all([runDecisionReminders({ now, ...scope }), runDecisionReminders({ now, ...scope })]);
  assert.equal(concurrent[0].created + concurrent[1].created, 0);

  const notes = await prisma.notification.findMany({ where: { workspaceId: f.workspace.id, type: { in: ["REVISIT_DUE", "OUTCOME_REVIEW_DUE"] } } });
  assert.deepEqual(notes.map((note) => [note.type, note.recipientUserId, note.dedupeKey]).sort((a, b) => a[0].localeCompare(b[0])), [
    ["REVISIT_DUE", f.owner.id, `revisit:${revisit.id}:${utcDay(-1, now).toISOString().slice(0, 10)}`],
    ["OUTCOME_REVIEW_DUE", f.owner.id, `outcome:${outcome.id}:${utcDay(0, now).toISOString().slice(0, 10)}`],
  ].sort((a, b) => a[0].localeCompare(b[0])));
  assert.match(notes.find((note) => note.type === "REVISIT_DUE").message, /^Time to revisit: /);
  assert.match(notes.find((note) => note.type === "OUTCOME_REVIEW_DUE").message, /^How did it go: /);
  assert.equal(notes.find((note) => note.type === "REVISIT_DUE").metadata.decisionId, revisit.id);

  // A new date is a new reminder.
  await prisma.decision.update({ where: { id: revisit.id }, data: { revisitAt: utcDay(0, now) } });
  assert.equal((await runDecisionReminders({ now, ...scope })).created, 1);

  // Recording the revisit marks its reminders read (FR-24).
  const current = await api(f.owner.id).decision.getById(ref(f, revisit));
  await api(f.owner.id).followThrough.recordRevisit({
    ...ref(f, revisit), expectedVersion: current.version, choice: "KEEP_DONE",
    assumptions: current.assumptions.map((item) => ({ id: item.id, state: "HOLDING" })),
  });
  assert.equal(await prisma.notification.count({ where: { workspaceId: f.workspace.id, type: "REVISIT_DUE", readAt: null } }), 0);
  assert.equal(await prisma.notification.count({ where: { workspaceId: f.workspace.id, type: "OUTCOME_REVIEW_DUE", readAt: null } }), 1);
});

test("reminders follow the owner's time zone, membership and notification level", async () => {
  const f = await fixture();
  const scope = { onlyWorkspaceIds: [f.workspace.id] };
  // 12:00 UTC: already tomorrow at UTC+14, still today at UTC-11.
  const now = new Date(utcDay(0).getTime() + 12 * 3_600_000);
  assert.equal(zoneDay(now, "Pacific/Kiritimati").toISOString(), utcDay(1, now).toISOString());
  assert.equal(zoneDay(now, "Pacific/Pago_Pago").toISOString(), utcDay(0, now).toISOString());
  assert.equal(zoneDay(now, "Not/AZone").toISOString(), utcDay(0, now).toISOString());

  const ahead = await decided(f);
  await prisma.decision.update({ where: { id: ahead.id }, data: { revisitAt: utcDay(1, now) } });
  await prisma.userPreference.upsert({ where: { userId: f.owner.id }, create: { userId: f.owner.id, timeZone: "Pacific/Pago_Pago" }, update: { timeZone: "Pacific/Pago_Pago" } });
  assert.equal((await runDecisionReminders({ now, ...scope })).created, 0, "not due yet in the owner's day");
  await prisma.userPreference.update({ where: { userId: f.owner.id }, data: { timeZone: "Pacific/Kiritimati" } });
  assert.equal((await runDecisionReminders({ now, ...scope })).created, 1, "due in the owner's day");

  // "Only what involves me" still gets reminders; "Nothing" does not (FR-40).
  const involved = await decided(f, { ownerId: f.other.id });
  await prisma.decision.update({ where: { id: involved.id }, data: { revisitAt: utcDay(-1, now) } });
  await prisma.workspaceNotificationLevel.create({ data: { workspaceId: f.workspace.id, userId: f.other.id, level: "INVOLVED" } });
  assert.equal((await runDecisionReminders({ now, ...scope })).created, 1);
  const silenced = await decided(f, { ownerId: f.creator.id });
  await prisma.decision.update({ where: { id: silenced.id }, data: { revisitAt: utcDay(-1, now) } });
  await prisma.workspaceNotificationLevel.create({ data: { workspaceId: f.workspace.id, userId: f.creator.id, level: "NONE" } });
  assert.equal((await runDecisionReminders({ now, ...scope })).created, 0);

  // An owner who is no longer a member gets nothing.
  const left = await decided(f, { ownerId: f.manager.id });
  await prisma.decision.update({ where: { id: left.id }, data: { revisitAt: utcDay(-1, now), ownerId: f.outsider.id } });
  assert.equal((await runDecisionReminders({ now, ...scope })).created, 0);
});

test("Needs you lists revisits, outcome reviews and answered-for questions, and clears them on recording", async () => {
  const f = await fixture();
  const revisit = await decided(f);
  const outcome = await decided(f);
  await prisma.decision.update({ where: { id: revisit.id }, data: { revisitAt: utcDay(-1) } });
  await prisma.decision.update({ where: { id: outcome.id }, data: { outcomeReviewAt: utcDay(-3) } });
  const comment = await prisma.comment.create({ data: { workspaceId: f.workspace.id, discussionId: f.discussion.id, authorId: f.owner.id, body: "Which **region** should we use?", createdAt: new Date(Date.now() - 3 * DAY) } });
  await prisma.comment.create({ data: { workspaceId: f.workspace.id, discussionId: f.discussion.id, authorId: f.other.id, parentCommentId: comment.id, depth: 1, body: "Frankfurt" } });
  const question = await prisma.commentQuestion.create({ data: { workspaceId: f.workspace.id, discussionId: f.discussion.id, commentId: comment.id, askerId: f.owner.id, createdAt: new Date(Date.now() - 3 * DAY) } });
  // A fresh question without replies is not a nudge yet.
  const fresh = await prisma.comment.create({ data: { workspaceId: f.workspace.id, discussionId: f.discussion.id, authorId: f.owner.id, body: "And the backups?" } });
  await prisma.commentQuestion.create({ data: { workspaceId: f.workspace.id, discussionId: f.discussion.id, commentId: fresh.id, askerId: f.owner.id } });

  const needs = await homeService.needsYou(f.owner.id, { all: true });
  const mine = needs.items.filter((item) => item.workspace.id === f.workspace.id);
  assert.deepEqual(mine.map((item) => item.kind).sort(), ["OUTCOME_REVIEW", "QUESTION", "REVISIT"]);
  const question0 = mine.find((item) => item.kind === "QUESTION");
  assert.equal(question0.excerpt, "Which region should we use?");
  assert.equal(question0.replyToCommentId, comment.id);
  // Due follow-through comes right after review requests (TDD, Background work).
  assert.deepEqual(mine.map((item) => item.kind).slice(0, 2).sort(), ["OUTCOME_REVIEW", "REVISIT"]);
  assert.equal((await homeService.needsYou(f.other.id, { all: true })).items.filter((item) => item.workspace.id === f.workspace.id && item.kind !== "OWN_PROPOSAL").length, 0, "only the owner and asker");

  // The digest lists them in their own sections (FR-41).
  const digest = await buildDigest(f.owner.id);
  assert.equal(digest.empty, false);
  assert.deepEqual(digest.revisitsDue.items.map((item) => item.kind).sort(), ["OUTCOME_REVIEW", "REVISIT"]);
  assert.equal(digest.openQuestions.total, 2);
  assert.ok(digest.needs.items.every((item) => !["REVISIT", "OUTCOME_REVIEW", "QUESTION"].includes(item.kind)));
  const { html, text } = renderDigest(digest, { baseUrl: "https://commons.example" });
  assert.match(html, /Revisits due · 2/);
  assert.match(html, /Open questions · 2/);
  assert.match(text, /REVISITS DUE \(2\)/);
  assert.match(text, new RegExp(`discussions/${f.discussion.id}#comment-${comment.id}`));

  // Recording clears the items at once.
  const current = await api(f.owner.id).decision.getById(ref(f, revisit));
  await api(f.owner.id).followThrough.recordRevisit({ ...ref(f, revisit), expectedVersion: current.version, choice: "KEEP_NEXT", nextAt: day(30), assumptions: current.assumptions.map((item) => ({ id: item.id, state: "HOLDING" })) });
  const reviewed = await api(f.owner.id).decision.getById(ref(f, outcome));
  await api(f.owner.id).followThrough.recordOutcome({ ...ref(f, outcome), expectedVersion: reviewed.version, result: "WORKED", nextStep: "KEEP" });
  await prisma.commentQuestion.update({ where: { id: question.id }, data: { answeredAt: new Date() } });
  const cleared = (await homeService.needsYou(f.owner.id, { all: true })).items.filter((item) => item.workspace.id === f.workspace.id);
  assert.deepEqual(cleared.map((item) => item.kind), []);
  const quiet = await buildDigest(f.owner.id);
  assert.equal(quiet.revisitsDue.total, 0);
  assert.equal(quiet.openQuestions.total, 1, "the fresh question is still open");
});

test("the reminders endpoint refuses callers without the shared secret", async () => {
  const { env } = jiti("../env.ts");
  const { POST } = jiti("../../app/api/decisions/reminders/route.ts");
  const call = (authorization) => POST(new Request("https://commons.test/api/decisions/reminders", { method: "POST", headers: authorization ? { authorization } : {} }));
  const saved = env.DIGEST_RUN_SECRET;
  try {
    env.DIGEST_RUN_SECRET = undefined;
    assert.equal((await call("Bearer anything")).status, 503, "not configured yet");
    env.DIGEST_RUN_SECRET = "s".repeat(40);
    assert.equal((await call()).status, 401);
    assert.equal((await call(`Bearer ${"t".repeat(40)}`)).status, 401, "same length, wrong secret");
  } finally {
    env.DIGEST_RUN_SECRET = saved;
  }
});
