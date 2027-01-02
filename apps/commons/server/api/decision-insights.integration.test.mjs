import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";

import createJiti from "jiti";

// Signature depth, row 7 (H2 TDD, Test plan): the timeline and decision
// health read models against a real database. Health counts match seeded
// data and leave out superseded and deleted decisions (FR-35); Home lists only
// workspaces with something to look at (FR-36); the timeline groups by month
// of the decided (or created) date, newest first, pages without gaps or
// repeats, carries each month's events and applies the shared filters (FR-33,
// FR-34); members only; and the NFR-3 timing over 1,000 decisions and 2,000
// links.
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

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const DAY = 86_400_000;

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `insights-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `insights_${unique}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function fixture(name = "Insights") {
  const [owner, member, outsider] = await Promise.all([user("Owner"), user("Member"), user("Outsider")]);
  const workspace = await prisma.workspace.create({ data: { name, slug: `insights-${suffix()}`, ownerId: owner.id } });
  await prisma.workspaceMember.createMany({
    data: [
      { workspaceId: workspace.id, userId: owner.id, role: "OWNER" },
      { workspaceId: workspace.id, userId: member.id, role: "MEMBER" },
    ],
  });
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: owner.id, title: "Storage", body: "Where should the records live?" } });
  return { owner, member, outsider, workspace, discussion };
}

const utcDay = (offset) => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + offset * DAY);
};

// A decision written straight to the table, owned by the workspace owner
// unless the test says otherwise.
function decision(f, data = {}) {
  return prisma.decision.create({
    data: {
      workspaceId: f.workspace.id, sourceDiscussionTitle: "Storage", createdById: f.owner.id, createdByLabel: "Owner",
      question: `Question ${suffix().slice(0, 8)}`, idempotencyKey: `insights-${suffix()}`, ownerId: f.owner.id, ...data,
    },
  });
}

async function expectCode(promise, code) {
  await assert.rejects(promise, (error) => error.code === code);
}

after(async () => {
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  redis.disconnect();
});

test("health counts match the data and leave out superseded and deleted decisions", async () => {
  const f = await fixture();
  const decided = { status: "DECIDED", decidedAt: new Date(Date.now() - 30 * DAY) };

  // Overdue revisits: due today counts, tomorrow does not, superseded and deleted never.
  await decision(f, { ...decided, revisitAt: utcDay(0) });
  await decision(f, { ...decided, revisitAt: utcDay(-5) });
  await decision(f, { ...decided, revisitAt: utcDay(1) });
  await decision(f, { ...decided, status: "SUPERSEDED", supersededAt: new Date(), revisitAt: utcDay(-5) });
  await decision(f, { ...decided, revisitAt: utcDay(-5), deletedAt: new Date() });

  // Waiting on review: a proposal with a review pending more than 7 days.
  const waiting = await decision(f);
  const fresh = await decision(f);
  const answered = await decision(f);
  const review = (target, state, ageDays) => prisma.decisionReview.create({
    data: {
      workspaceId: f.workspace.id, decisionId: target.id, reviewerId: f.member.id, reviewerLabel: "Member",
      requestedById: f.owner.id, requestedByLabel: "Owner", state, createdAt: new Date(Date.now() - ageDays * DAY),
    },
  });
  await review(waiting, "PENDING", 8);
  await review(fresh, "PENDING", 2);
  await review(answered, "APPROVED", 10);

  // Failed assumptions: one per decision however many failed.
  const shaky = await decision(f, decided);
  const steady = await decision(f, decided);
  await prisma.decisionAssumption.createMany({
    data: [
      { workspaceId: f.workspace.id, decisionId: shaky.id, position: 0, text: "Traffic stays flat", state: "FAILED" },
      { workspaceId: f.workspace.id, decisionId: shaky.id, position: 1, text: "Costs stay low", state: "FAILED" },
      { workspaceId: f.workspace.id, decisionId: steady.id, position: 0, text: "The team stays", state: "HOLDING" },
    ],
  });

  // Outcome reviews due: finalized only.
  await decision(f, { ...decided, outcomeReviewAt: utcDay(-1) });
  await decision(f, { outcomeReviewAt: utcDay(-1) });

  // No owner: proposals and finalized, not superseded.
  await decision(f, { ownerId: null });
  await decision(f, { ...decided, ownerId: null });
  await decision(f, { ...decided, ownerId: null, status: "SUPERSEDED", supersededAt: new Date() });

  // Open questions: unanswered only; an answered one is not counted.
  const comments = await Promise.all([1, 2, 3].map((n) => prisma.comment.create({ data: { workspaceId: f.workspace.id, discussionId: f.discussion.id, authorId: f.member.id, body: `Question ${n}?` } })));
  await prisma.commentQuestion.createMany({
    data: comments.map((comment, index) => ({
      workspaceId: f.workspace.id, discussionId: f.discussion.id, commentId: comment.id, askerId: f.member.id,
      answeredAt: index === 2 ? new Date() : null,
    })),
  });

  const health = await api(f.member.id).decisionInsights.health({ workspaceId: f.workspace.id });
  assert.deepEqual(health.counts, { overdueRevisits: 2, waitingReviews: 1, failedAssumptions: 1, openQuestions: 2, outcomeReviewsDue: 1, noOwner: 2, decidedNoPlan: 7 });
  assert.equal(health.total, 16);

  // Each count is the same filter the decision list opens with (FR-35).
  const list = (filter) => api(f.member.id).decision.listByWorkspace({ workspaceId: f.workspace.id, health: filter, take: 50 });
  assert.equal((await list("overdue-revisit")).items.length, 2);
  assert.equal((await list("waiting-review")).items.length, 1);
  assert.equal((await list("no-owner")).items.length, 2);

  // A deleted comment takes its question with it (FR-8).
  await prisma.comment.delete({ where: { id: comments[0].id } });
  assert.equal((await api(f.owner.id).decisionInsights.health({ workspaceId: f.workspace.id })).counts.openQuestions, 1);

  await expectCode(api(f.outsider.id).decisionInsights.health({ workspaceId: f.workspace.id }), "NOT_FOUND");
});

test("Home lists only the member's workspaces with something to look at", async () => {
  const busy = await fixture("Busy");
  const calm = await fixture("Calm");
  // The busy workspace's owner also belongs to the calm one.
  await prisma.workspaceMember.create({ data: { workspaceId: calm.workspace.id, userId: busy.owner.id, role: "MEMBER" } });
  await decision(busy, { ownerId: null });
  await decision(busy, { status: "DECIDED", decidedAt: new Date(), revisitAt: utcDay(-1) });
  await decision(calm, { status: "DECIDED", decidedAt: new Date(), revisitAt: utcDay(10) });

  const home = await api(busy.owner.id).decisionInsights.healthForHome();
  assert.deepEqual(home.workspaces.map((workspace) => [workspace.id, workspace.total]), [[busy.workspace.id, 2]]);
  assert.equal(home.workspaces[0].name, "Busy");
  assert.equal(home.workspaces[0].counts.noOwner, 1);
  assert.equal(home.workspaces[0].counts.overdueRevisits, 1);

  // A member of the calm workspace only sees no card.
  assert.deepEqual((await api(calm.member.id).decisionInsights.healthForHome()).workspaces, []);
  // Someone in no workspace gets an empty list, not an error.
  assert.deepEqual((await api(busy.outsider.id).decisionInsights.healthForHome()).workspaces, []);
});

test("the timeline groups by decided or created month, newest first, with that month's events", async () => {
  const f = await fixture();
  const at = (iso) => new Date(iso);
  // Proposed in October, decided in November, revisited in November and
  // December, outcome reviewed in December.
  const storage = await decision(f, {
    question: "Use PostgreSQL", type: "ADR", status: "DECIDED", confidence: "HIGH", reversibility: "COSTLY",
    createdAt: at("2026-10-20T09:00:00Z"), decidedAt: at("2026-11-03T10:00:00Z"),
  });
  await prisma.decisionRevisit.createMany({
    data: [
      { workspaceId: f.workspace.id, decisionId: storage.id, actorLabel: "Owner", choice: "KEEP_NEXT", assumptions: [], createdAt: at("2026-11-20T10:00:00Z") },
      { workspaceId: f.workspace.id, decisionId: storage.id, actorLabel: "Owner", choice: "KEEP_DONE", assumptions: [], createdAt: at("2026-12-02T10:00:00Z") },
    ],
  });
  await prisma.decisionOutcome.create({ data: { workspaceId: f.workspace.id, decisionId: storage.id, actorLabel: "Owner", result: "WORKED", nextStep: "KEEP", createdAt: at("2026-12-05T10:00:00Z") } });
  // A proposal sits in its created month.
  const proposal = await decision(f, { question: "Adopt RFCs", type: "RFC", ownerId: null, createdAt: at("2026-11-15T09:00:00Z") });
  // Replaced: in the month it was decided, with its replacement event if that month.
  const replaced = await decision(f, { question: "Use SQLite", status: "SUPERSEDED", createdAt: at("2026-09-01T09:00:00Z"), decidedAt: at("2026-09-02T09:00:00Z"), supersededAt: at("2026-09-28T09:00:00Z") });
  const newest = await decision(f, { question: "Ship on Fridays", status: "DECIDED", type: "POLICY", createdAt: at("2026-12-01T09:00:00Z"), decidedAt: at("2026-12-10T09:00:00Z") });
  await decision(f, { question: "Deleted", status: "DECIDED", decidedAt: at("2026-12-11T09:00:00Z"), deletedAt: new Date() });

  const page = await api(f.member.id).decisionInsights.timeline({ workspaceId: f.workspace.id });
  assert.deepEqual(page.items.map((item) => [item.id, item.month]), [
    [newest.id, "2026-12"], [proposal.id, "2026-11"], [storage.id, "2026-11"], [replaced.id, "2026-09"],
  ]);
  assert.equal(page.nextCursor, null);

  const byId = new Map(page.items.map((item) => [item.id, item]));
  const kinds = (id) => byId.get(id).events.map((event) => [event.kind, event.detail]);
  // November: finalized and the first revisit; October's proposal and December's events are not this month's.
  assert.deepEqual(kinds(storage.id), [["FINALIZED", null], ["REVISITED", "KEEP_NEXT"]]);
  assert.deepEqual(kinds(proposal.id), [["PROPOSED", null]]);
  assert.deepEqual(kinds(replaced.id), [["PROPOSED", null], ["FINALIZED", null], ["SUPERSEDED", null]]);
  assert.deepEqual(kinds(newest.id), [["PROPOSED", null], ["FINALIZED", null]]);
  const record = byId.get(storage.id);
  assert.equal(record.type, "ADR");
  assert.equal(record.confidence, "HIGH");
  assert.equal(record.reversibility, "COSTLY");
  assert.deepEqual(record.owner, { id: f.owner.id, label: "Owner" });
  assert.equal(byId.get(proposal.id).owner, null);

  // Filters combine as on the list (FR-34).
  const filtered = await api(f.member.id).decisionInsights.timeline({ workspaceId: f.workspace.id, owner: "none" });
  assert.deepEqual(filtered.items.map((item) => item.id), [proposal.id]);
  const decidedAdr = await api(f.member.id).decisionInsights.timeline({ workspaceId: f.workspace.id, type: "ADR", status: "DECIDED" });
  assert.deepEqual(decidedAdr.items.map((item) => item.id), [storage.id]);

  await expectCode(api(f.outsider.id).decisionInsights.timeline({ workspaceId: f.workspace.id }), "NOT_FOUND");
  await expectCode(api(f.member.id).decisionInsights.timeline({ workspaceId: f.workspace.id, cursor: "not-a-cursor" }), "BAD_REQUEST");
});

test("the timeline pages through decided and proposed decisions without gaps or repeats", async () => {
  const f = await fixture();
  const base = Date.UTC(2026, 5, 1);
  const created = [];
  // Interleaved: proposals by created date, decisions by decided date. The
  // last proposal shares its time with a decided one (index 10), so the id
  // breaks the tie across the two streams.
  for (let index = 0; index < 13; index += 1) {
    const time = new Date(base + (index === 12 ? 15 * DAY : Math.floor(index / 2) * 3 * DAY + (index % 2) * DAY));
    const row = index % 3 === 0
      ? await decision(f, { createdAt: time })
      : await decision(f, { status: "DECIDED", createdAt: new Date(base - 100 * DAY), decidedAt: time });
    created.push({ id: row.id, at: time });
  }
  const expected = [...created].sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1)).map((row) => row.id);

  const seen = [];
  let cursor;
  let pages = 0;
  do {
    const page = await api(f.owner.id).decisionInsights.timeline({ workspaceId: f.workspace.id, take: 4, cursor });
    seen.push(...page.items.map((item) => item.id));
    cursor = page.nextCursor ?? undefined;
    pages += 1;
  } while (cursor && pages < 10);
  assert.deepEqual(seen, expected);
  assert.equal(pages, 4);
});

test("NFR-3: timeline and health answer under 300 ms at p95 for 1,000 decisions and 2,000 links", async () => {
  const f = await fixture("Large");
  const base = Date.UTC(2025, 0, 1);
  const rows = Array.from({ length: 1000 }, (_, index) => {
    const decided = index % 4 !== 0;
    return {
      workspaceId: f.workspace.id, sourceDiscussionTitle: "Storage", createdById: f.owner.id, createdByLabel: "Owner",
      question: `Decision ${index}`, idempotencyKey: `insights-large-${suffix()}`, ownerId: index % 10 === 0 ? null : f.owner.id,
      status: decided ? "DECIDED" : "PROPOSED", createdAt: new Date(base + index * 3_600_000),
      decidedAt: decided ? new Date(base + index * 3_600_000 + 1_800_000) : null,
      revisitAt: index % 7 === 0 ? utcDay(-1) : null, type: ["GENERAL", "ADR", "RFC"][index % 3],
    };
  });
  const decisions = await prisma.decision.createManyAndReturn({ data: rows, select: { id: true } });
  const ids = decisions.map((row) => row.id);
  const links = ids.flatMap((id, index) => [
    { workspaceId: f.workspace.id, fromId: id, toId: ids[(index + 1) % ids.length], type: "DEPENDS_ON", createdByLabel: "Owner" },
    { workspaceId: f.workspace.id, fromId: id, toId: ids[(index + 7) % ids.length], type: "RELATES_TO", createdByLabel: "Owner" },
  ]);
  await prisma.decisionLink.createMany({ data: links });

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
  const caller = api(f.owner.id);
  const timeline = await p95(() => caller.decisionInsights.timeline({ workspaceId: f.workspace.id }));
  const filtered = await p95(() => caller.decisionInsights.timeline({ workspaceId: f.workspace.id, type: "ADR", owner: f.owner.id }));
  const health = await p95(() => caller.decisionInsights.health({ workspaceId: f.workspace.id }));
  const home = await p95(() => caller.decisionInsights.healthForHome());
  for (const [name, value] of Object.entries({ timeline, filtered, health, home })) {
    assert.ok(value < 300, `${name} p95 was ${value.toFixed(1)} ms`);
  }
  const first = await caller.decisionInsights.timeline({ workspaceId: f.workspace.id });
  assert.equal(first.items.length, 50);
  assert.ok(first.nextCursor);
});
