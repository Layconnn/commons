import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test, { after } from "node:test";

import createJiti from "jiti";

// Signature depth, row 1 (H2 TDD, Test plan): decision types, template
// fields, the options matrix, confidence, reversibility, owner, assumptions
// and dates against a real database. Covers create and edit with every new
// field, revisions holding them (FR-42), search over template text (FR-16),
// the migration's owner backfill (FR-20, NFR-1), the default outcome review
// date on finalize (FR-26), decisionDetails with steward permissions (NFR-7),
// list filters (FR-34, FR-35), promotion from a comment (FR-1 to FR-3, FR-6),
// member removal clearing the owner, and the migration's CHECK constraints.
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
// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
// Notifications (a promoted question tells its asker) are dropped, not queued;
// question.integration.test.mjs covers them.
const { notificationQueue } = jiti("../queue/notification.queue.ts");
notificationQueue.add = async (_name, _payload, options) => ({ id: options.jobId });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `depth-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `depth_${unique}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function fixture() {
  const [owner, admin, author, other, outsider] = await Promise.all([user("Owner"), user("Admin"), user("Author"), user("Other"), user("Outsider")]);
  const workspace = await prisma.workspace.create({ data: { name: "Signature depth", slug: `depth-${suffix()}`, ownerId: owner.id } });
  await prisma.workspaceMember.createMany({
    data: [
      { workspaceId: workspace.id, userId: owner.id, role: "OWNER" },
      { workspaceId: workspace.id, userId: admin.id, role: "ADMIN" },
      { workspaceId: workspace.id, userId: author.id, role: "MEMBER" },
      { workspaceId: workspace.id, userId: other.id, role: "MEMBER" },
    ],
  });
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: owner.id, title: "Storage", body: "Where should the records live?" } });
  return { owner, admin, author, other, outsider, workspace, discussion };
}

const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const utcDay = (offset) => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + offset * 86_400_000);
};

const matrix = {
  criteria: [{ id: "cost", label: "Cost", weight: 3 }, { id: "ops", label: "Operations", weight: 2 }],
  options: [
    { id: "pg", label: "PostgreSQL", scores: { ops: 4, cost: 4 } },
    { id: "doc", label: "Document store", scores: { cost: 5, ops: 2 } },
  ],
  chosenOptionId: "pg",
};

function proposal(f, overrides = {}) {
  return {
    workspaceId: f.workspace.id, sourceDiscussionId: f.discussion.id,
    question: "Which storage should we use?", outcome: "Use PostgreSQL",
    rationale: "Transactions fit the workflow", idempotencyKey: randomUUID(), ...overrides,
  };
}

const ref = (f, decision) => ({ workspaceId: f.workspace.id, decisionId: decision.id });

async function expectCode(promise, code) {
  await assert.rejects(promise, (error) => error.code === code);
}

async function activityKinds(subjectId) {
  return (await prisma.activityEvent.findMany({ where: { subjectId }, orderBy: { createdAt: "asc" }, select: { kind: true } })).map((row) => row.kind);
}

after(async () => {
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("create with every new field, read back with server totals, revision and search", async () => {
  const f = await fixture();
  const words = `zephyrine${suffix().slice(0, 6)}`;
  const created = await api(f.author.id).decision.create(proposal(f, {
    type: "ADR", rationale: undefined,
    templateFields: { context: `Growth needs ${words} durability`, consequences: "  More ops work  " },
    alternatives: "A document store",
    optionsMatrix: matrix, confidence: "HIGH", reversibility: "COSTLY", ownerId: f.other.id,
    revisitAt: day(30), outcomeReviewAt: day(120),
  }));
  assert.equal(created.type, "ADR");
  assert.equal(created.owner.id, f.other.id);
  assert.equal(created.owner.label, "Other");
  assert.equal(created.revisitAt.toISOString(), `${day(30)}T00:00:00.000Z`);

  const record = await api(f.admin.id).decision.getById(ref(f, created));
  assert.deepEqual(record.templateFields, { context: `Growth needs ${words} durability`, consequences: "More ops work" });
  assert.equal(record.confidence, "HIGH");
  assert.equal(record.reversibility, "COSTLY");
  assert.deepEqual(record.matrix.ranked.map((option) => [option.id, option.total]), [["pg", 20], ["doc", 19]]);
  assert.equal(record.matrix.chosenOverHigher, false);
  assert.equal(record.source, null);

  const [revision] = await prisma.decisionRevision.findMany({ where: { decisionId: created.id } });
  assert.equal(revision.type, "ADR");
  assert.equal(revision.ownerId, f.other.id);
  assert.equal(revision.ownerLabel, "Other");
  assert.equal(revision.confidence, "HIGH");
  // JSONB orders keys itself; what matters is one score per criterion.
  assert.deepEqual(revision.optionsMatrix.options.map((option) => Object.keys(option.scores).sort()), [["cost", "ops"], ["cost", "ops"]]);

  // Words in template fields match in search (FR-16), at the body weight.
  const stored = await prisma.decision.findUniqueOrThrow({ where: { id: created.id }, select: { templateText: true } });
  assert.match(stored.templateText, new RegExp(words));
  const hits = await prisma.$queryRaw`SELECT "id" FROM "Decision" WHERE "searchVector" @@ plainto_tsquery('simple', ${words})`;
  assert.deepEqual(hits.map((row) => row.id), [created.id]);
  assert.deepEqual(await activityKinds(created.id), ["DECISION_PROPOSED"]);
});

test("the server refuses fields a type lacks, unknown keys, past dates and non-member owners", async () => {
  const f = await fixture();
  await expectCode(api(f.author.id).decision.create(proposal(f, { type: "ADR" })), "BAD_REQUEST");
  await expectCode(api(f.author.id).decision.create(proposal(f, { type: "ADR", templateFields: { context: "x", bogus: "y" }, rationale: undefined })), "BAD_REQUEST");
  await expectCode(api(f.author.id).decision.create(proposal(f, { type: "ADR", templateFields: { context: "x" } })), "BAD_REQUEST");
  await expectCode(api(f.author.id).decision.create(proposal(f, { revisitAt: day(-3) })), "BAD_REQUEST");
  await expectCode(api(f.author.id).decision.create(proposal(f, { ownerId: f.outsider.id })), "BAD_REQUEST");
  await expectCode(api(f.author.id).decision.create(proposal(f, { optionsMatrix: { ...matrix, criteria: [{ id: "cost", label: "Cost", weight: 9 }] } })), "BAD_REQUEST");
  assert.equal(await prisma.decision.count({ where: { workspaceId: f.workspace.id } }), 0);
});

test("stewards edit proposals; a type change keeps shared text and clears the rest; every edit is a revision", async () => {
  const f = await fixture();
  const created = await api(f.author.id).decision.create(proposal(f, { alternatives: "Document store", followUp: "Measure", ownerId: f.other.id }));
  // The owner is a steward although a plain member; another member is not.
  await expectCode(api(f.outsider.id).decision.edit({ ...ref(f, created), expectedVersion: 1, confidence: "LOW" }), "NOT_FOUND");
  const asOwner = await api(f.other.id).decision.edit({ ...ref(f, created), expectedVersion: 1, confidence: "LOW", optionsMatrix: matrix });
  assert.equal(asOwner.version, 2);
  await api(f.owner.id).decision.edit({ ...ref(f, created), expectedVersion: 2, ownerId: f.admin.id });
  await expectCode(api(f.other.id).decision.edit({ ...ref(f, created), expectedVersion: 3, confidence: "HIGH" }), "FORBIDDEN");
  await expectCode(api(f.author.id).decision.edit({ ...ref(f, created), expectedVersion: 2, confidence: "HIGH" }), "CONFLICT");

  const toRfc = await api(f.author.id).decision.edit({ ...ref(f, created), expectedVersion: 3, type: "RFC", templateFields: { summary: "Move to PostgreSQL" } });
  assert.equal(toRfc.type, "RFC");
  assert.equal(toRfc.rationale, null);
  assert.equal(toRfc.alternatives, null);
  assert.equal(toRfc.followUp, null);
  const toAdr = await api(f.author.id).decision.edit({ ...ref(f, created), expectedVersion: 4, type: "ADR", templateFields: { context: "Growth" }, alternatives: "MySQL" });
  assert.equal(toAdr.alternatives, "MySQL");
  assert.deepEqual(toAdr.templateFields, { context: "Growth" });
  await expectCode(api(f.author.id).decision.edit({ ...ref(f, created), expectedVersion: 5, type: "POLICY" }), "BAD_REQUEST");
  await expectCode(api(f.author.id).decision.edit({ ...ref(f, created), expectedVersion: 5, rationale: "ADR has no rationale" }), "BAD_REQUEST");

  const revisions = await prisma.decisionRevision.findMany({ where: { decisionId: created.id }, orderBy: { version: "asc" } });
  assert.deepEqual(revisions.map((revision) => [revision.version, revision.type]), [[1, "GENERAL"], [2, "GENERAL"], [3, "GENERAL"], [4, "RFC"], [5, "ADR"]]);
  assert.equal(revisions[1].confidence, "LOW");
  assert.equal(revisions[1].optionsMatrix.chosenOptionId, "pg");
  assert.equal(revisions[2].ownerLabel, "Admin");
  // Earlier revisions keep the text the type change cleared (FR-42).
  assert.equal(revisions[2].rationale, "Transactions fit the workflow");
});

test("finalizing sets the outcome review 90 days on, keeps a chosen date, or none", async () => {
  const f = await fixture();
  const a = await api(f.author.id).decision.create(proposal(f, { question: "Default date?" }));
  const finalized = await api(f.owner.id).decision.finalize({ ...ref(f, a), expectedVersion: a.version });
  assert.equal(finalized.outcomeReviewAt.toISOString(), utcDay(90).toISOString());

  const b = await api(f.author.id).decision.create(proposal(f, { question: "Chosen date?", outcomeReviewAt: day(10) }));
  assert.equal((await api(f.owner.id).decision.finalize({ ...ref(f, b), expectedVersion: b.version })).outcomeReviewAt.toISOString(), `${day(10)}T00:00:00.000Z`);

  const c = await api(f.author.id).decision.create(proposal(f, { question: "No review?" }));
  assert.equal((await api(f.owner.id).decision.finalize({ ...ref(f, c), expectedVersion: c.version, outcomeReviewAt: null })).outcomeReviewAt, null);

  // Other types need their required field and an outcome, not a rationale.
  const adr = await api(f.author.id).decision.create(proposal(f, { question: "ADR?", type: "ADR", rationale: undefined, templateFields: { context: "Why now" } }));
  const decided = await api(f.owner.id).decision.finalize({ ...ref(f, adr), expectedVersion: adr.version });
  assert.equal(decided.status, "DECIDED");
  const revision = await prisma.decisionRevision.findFirstOrThrow({ where: { decisionId: adr.id, action: "FINALIZE" } });
  assert.equal(revision.outcomeReviewAt.toISOString(), utcDay(90).toISOString());
});

test("decisionDetails: stewards set badges, owner, assumptions and dates after finalizing; each is a revision and an event", async () => {
  const f = await fixture();
  const created = await api(f.author.id).decision.create(proposal(f));
  const decided = await api(f.owner.id).decision.finalize({ ...ref(f, created), expectedVersion: created.version });
  let version = decided.version;

  await expectCode(api(f.other.id).decisionDetails.setBadges({ ...ref(f, created), expectedVersion: version, confidence: "LOW" }), "FORBIDDEN");
  await expectCode(api(f.outsider.id).decisionDetails.setBadges({ ...ref(f, created), expectedVersion: version, confidence: "LOW" }), "NOT_FOUND");
  let record = await api(f.author.id).decisionDetails.setBadges({ ...ref(f, created), expectedVersion: version, confidence: "MEDIUM", reversibility: "ONE_WAY" });
  assert.equal(record.confidence, "MEDIUM");
  assert.equal(record.reversibility, "ONE_WAY");
  version = record.version;
  await expectCode(api(f.author.id).decisionDetails.setBadges({ ...ref(f, created), expectedVersion: version - 1, confidence: "LOW" }), "CONFLICT");

  await expectCode(api(f.author.id).decisionDetails.setOwner({ ...ref(f, created), expectedVersion: version, ownerId: f.outsider.id }), "BAD_REQUEST");
  record = await api(f.author.id).decisionDetails.setOwner({ ...ref(f, created), expectedVersion: version, ownerId: f.other.id });
  assert.equal(record.owner.id, f.other.id);
  version = record.version;

  // The new owner is a steward now.
  record = await api(f.other.id).decisionDetails.setAssumptions({ ...ref(f, created), expectedVersion: version, assumptions: [
    { text: "Traffic stays under 1,000 writes a second" },
    { text: "The team knows SQL", state: "FAILED", note: "Two new hires do not" },
  ] });
  assert.deepEqual(record.assumptions.map((item) => [item.text, item.state]), [["Traffic stays under 1,000 writes a second", "HOLDING"], ["The team knows SQL", "FAILED"]]);
  assert.ok(record.assumptions[1].checkedAt);
  version = record.version;
  const [first, second] = record.assumptions;
  record = await api(f.other.id).decisionDetails.setAssumptions({ ...ref(f, created), expectedVersion: version, assumptions: [
    { id: second.id, text: "The team knows SQL", state: "HOLDING" },
    { text: "Backups are tested monthly" },
  ] });
  assert.deepEqual(record.assumptions.map((item) => item.text), ["The team knows SQL", "Backups are tested monthly"]);
  assert.equal(record.assumptions[0].id, second.id);
  assert.equal(await prisma.decisionAssumption.count({ where: { id: first.id } }), 0);
  version = record.version;
  await expectCode(api(f.other.id).decisionDetails.setAssumptions({ ...ref(f, created), expectedVersion: version, assumptions: Array.from({ length: 11 }, (_, index) => ({ text: `Assumption ${index}` })) }), "BAD_REQUEST");

  await expectCode(api(f.other.id).decisionDetails.setDates({ ...ref(f, created), expectedVersion: version, revisitAt: day(-2) }), "BAD_REQUEST");
  record = await api(f.other.id).decisionDetails.setDates({ ...ref(f, created), expectedVersion: version, revisitAt: day(60), outcomeReviewAt: null });
  assert.equal(record.revisitAt.toISOString(), `${day(60)}T00:00:00.000Z`);
  assert.equal(record.outcomeReviewAt, null);

  const revisions = await prisma.decisionRevision.findMany({ where: { decisionId: created.id, action: "EDIT" }, orderBy: { version: "asc" } });
  assert.equal(revisions.length, 5);
  assert.equal(revisions[2].assumptions.length, 2);
  assert.equal(revisions[2].assumptions[1].state, "FAILED");
  assert.equal(revisions.at(-1).revisitAt.toISOString(), `${day(60)}T00:00:00.000Z`);
  const kinds = await activityKinds(created.id);
  assert.equal(kinds.filter((kind) => kind === "DECISION_DETAILS_CHANGED").length, 5);
  // A refused change wrote nothing (same transaction, NFR-2).
  assert.equal(await prisma.decisionRevision.count({ where: { decisionId: created.id } }), 7);
});

test("list filters: type, owner (including none), confidence and health slices", async () => {
  const f = await fixture();
  const general = await api(f.author.id).decision.create(proposal(f, { question: "General one", confidence: "LOW" }));
  const adr = await api(f.author.id).decision.create(proposal(f, { question: "ADR one", type: "ADR", rationale: undefined, templateFields: { context: "c" }, ownerId: f.other.id, confidence: "HIGH" }));
  await prisma.decision.update({ where: { id: general.id }, data: { ownerId: null } });
  await prisma.decisionAssumption.create({ data: { workspaceId: f.workspace.id, decisionId: adr.id, position: 0, text: "Holds?", state: "FAILED" } });
  const list = async (filters) => (await api(f.owner.id).decision.listByWorkspace({ workspaceId: f.workspace.id, ...filters })).items.map((item) => item.question);
  assert.deepEqual(await list({ type: "ADR" }), ["ADR one"]);
  assert.deepEqual(await list({ owner: "none" }), ["General one"]);
  assert.deepEqual(await list({ owner: f.other.id }), ["ADR one"]);
  assert.deepEqual(await list({ confidence: "LOW" }), ["General one"]);
  assert.deepEqual(await list({ health: "no-owner" }), ["General one"]);
  assert.deepEqual(await list({ health: "failed-assumption" }), ["ADR one"]);
  assert.deepEqual(await list({ type: "ADR", confidence: "LOW" }), []);
  const items = (await api(f.owner.id).decision.listByWorkspace({ workspaceId: f.workspace.id, type: "ADR" })).items;
  assert.equal(items[0].owner.label, "Other");
  assert.equal(items[0].confidence, "HIGH");
});

test("promoting a comment keeps its quote, answers its question and survives deletion", async () => {
  const f = await fixture();
  const comment = await prisma.comment.create({ data: { workspaceId: f.workspace.id, discussionId: f.discussion.id, authorId: f.other.id, body: "Should we move to PostgreSQL this quarter?" } });
  const elsewhere = await prisma.discussion.create({ data: { workspaceId: f.workspace.id, authorId: f.owner.id, title: "Other", body: "Other topic" } });
  await prisma.commentQuestion.create({ data: { workspaceId: f.workspace.id, discussionId: f.discussion.id, commentId: comment.id, askerId: f.other.id } });

  await expectCode(api(f.author.id).decision.create(proposal(f, { sourceDiscussionId: elsewhere.id, sourceCommentId: comment.id })), "NOT_FOUND");
  const whole = await api(f.author.id).decision.create(proposal(f, { question: "Whole comment", sourceCommentId: comment.id }));
  assert.equal(whole.sourceQuote, comment.body);
  const selection = await api(f.author.id).decision.create(proposal(f, { question: "Selection", sourceCommentId: comment.id, sourceQuote: "move to PostgreSQL" }));
  assert.equal(selection.sourceQuote, "move to PostgreSQL");
  assert.deepEqual(await activityKinds(whole.id), ["DECISION_PROMOTED_FROM_COMMENT"]);

  const question = await prisma.commentQuestion.findUniqueOrThrow({ where: { commentId: comment.id } });
  assert.equal(question.answerDecisionId, whole.id);
  assert.ok(question.answeredAt);
  assert.deepEqual(await activityKinds(comment.id), ["QUESTION_ANSWERED"]);

  let record = await api(f.owner.id).decision.getById(ref(f, selection));
  assert.equal(record.source.quote, "move to PostgreSQL");
  assert.equal(record.source.comment.authorLabel, "Other");
  await prisma.comment.delete({ where: { id: comment.id } });
  record = await api(f.owner.id).decision.getById(ref(f, selection));
  assert.equal(record.source.quote, "move to PostgreSQL");
  assert.equal(record.source.comment, null);
});

test("a removed or departing member stops owning decisions", async () => {
  const f = await fixture();
  const owned = await api(f.author.id).decision.create(proposal(f, { question: "Owned by Other", ownerId: f.other.id }));
  const mine = await api(f.author.id).decision.create(proposal(f, { question: "Owned by Author" }));
  await api(f.admin.id).workspace.removeMember({ workspaceId: f.workspace.id, userId: f.other.id });
  assert.equal((await prisma.decision.findUniqueOrThrow({ where: { id: owned.id } })).ownerId, null);
  assert.equal((await prisma.decision.findUniqueOrThrow({ where: { id: mine.id } })).ownerId, f.author.id);
  await api(f.author.id).workspace.leave({ workspaceId: f.workspace.id });
  assert.equal((await prisma.decision.findUniqueOrThrow({ where: { id: mine.id } })).ownerId, null);
});

test("the migration's backfill makes creators owners while they are members, and existing rows read as General", async () => {
  const f = await fixture();
  const stays = await api(f.author.id).decision.create(proposal(f, { question: "Creator stays" }));
  const leaves = await api(f.other.id).decision.create(proposal(f, { question: "Creator leaves" }));
  // As before the migration: no owner, and Other has since left.
  await prisma.decision.updateMany({ where: { id: { in: [stays.id, leaves.id] } }, data: { ownerId: null } });
  await prisma.workspaceMember.delete({ where: { workspaceId_userId: { workspaceId: f.workspace.id, userId: f.other.id } } });

  const sql = readFileSync(new URL("../../prisma/migrations/20261230_signature_depth/migration.sql", import.meta.url), "utf8");
  const backfill = sql.match(/UPDATE "Decision" d[\s\S]*?;/)?.[0];
  assert.ok(backfill, "the migration backfills owners");
  // Scoped to this workspace so other suites' rows are untouched.
  await prisma.$executeRawUnsafe(backfill.replace(`WHERE d."createdById" IS NOT NULL`, `WHERE d."workspaceId" = '${f.workspace.id}' AND d."createdById" IS NOT NULL`));
  assert.equal((await prisma.decision.findUniqueOrThrow({ where: { id: stays.id } })).ownerId, f.author.id);
  assert.equal((await prisma.decision.findUniqueOrThrow({ where: { id: leaves.id } })).ownerId, null);

  const record = await api(f.owner.id).decision.getById(ref(f, stays));
  assert.equal(record.type, "GENERAL");
  assert.equal(record.templateFields, null);
  assert.equal(record.matrix, null);
  assert.equal(record.outcomeReviewAt, null);
});

test("the migration's CHECK constraints refuse what the app cannot show", async () => {
  const f = await fixture();
  const a = await api(f.author.id).decision.create(proposal(f, { question: "A" }));
  const b = await api(f.author.id).decision.create(proposal(f, { question: "B" }));
  // A CHECK violation is SQLSTATE 23514; Prisma reports it with the constraint.
  const refused = (promise) => assert.rejects(promise, (error) => /23514|check|P2004/i.test(`${error?.code} ${error?.message} ${error?.meta ? JSON.stringify(error.meta) : ""}`));
  await refused(prisma.decisionLink.create({ data: { workspaceId: f.workspace.id, fromId: a.id, toId: a.id, type: "RELATES_TO", createdByLabel: "Author" } }));
  await prisma.decisionLink.create({ data: { workspaceId: f.workspace.id, fromId: a.id, toId: b.id, type: "DEPENDS_ON", createdByLabel: "Author" } });
  await refused(prisma.decisionDissent.create({ data: { workspaceId: f.workspace.id, decisionId: a.id, authorId: f.other.id, authorLabel: "Other", body: "too short" } }));
  await refused(prisma.decisionAssumption.create({ data: { workspaceId: f.workspace.id, decisionId: a.id, position: 10, text: "Eleventh" } }));
  await refused(prisma.decisionOutcome.create({ data: { workspaceId: f.workspace.id, decisionId: a.id, actorLabel: "Owner", result: "TOO_EARLY", nextStep: "KEEP" } }));
  await refused(prisma.savedView.create({ data: { userId: f.owner.id, workspaceId: f.workspace.id, name: " ", page: "DECISIONS", query: "", position: 0 } }));
  const review = await prisma.decisionReview.create({ data: { workspaceId: f.workspace.id, decisionId: a.id, reviewerId: f.other.id, reviewerLabel: "Other", requestedById: f.owner.id, requestedByLabel: "Owner" } });
  await refused(prisma.decisionReview.update({ where: { id: review.id }, data: { state: "DISAGREE_COMMIT", note: "short" } }));
  const agreed = await prisma.decisionReview.update({ where: { id: review.id }, data: { state: "DISAGREE_COMMIT", note: "I would pick another store, but I commit." } });
  assert.equal(agreed.state, "DISAGREE_COMMIT");
});
