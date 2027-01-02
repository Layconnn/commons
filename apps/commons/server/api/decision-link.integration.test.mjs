import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";

import createJiti from "jiti";

// Signature depth, row 6 (H2 TDD, Test plan): links between decisions and the
// graph against a real database. Covers FR-29 (same workspace, not itself, no
// duplicate, no DEPENDS_ON loop, also when two links race), FR-30 (a steward
// of either decision removes a link), the wording on each side with
// supersession beside links, one activity event per change (FR-39, NFR-2),
// permissions per role (NFR-7), candidates, and decisionInsights.graph: the
// 300 most recently updated, filters, edges between shown nodes only, and
// the NFR-3 timing over 1,000 decisions and 2,000 links.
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

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `links-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `links_${unique}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function fixture() {
  const [owner, admin, author, other, outsider] = await Promise.all([user("Owner"), user("Admin"), user("Author"), user("Other"), user("Outsider")]);
  const workspace = await prisma.workspace.create({ data: { name: "Links", slug: `links-${suffix()}`, ownerId: owner.id } });
  await prisma.workspaceMember.createMany({
    data: [
      { workspaceId: workspace.id, userId: owner.id, role: "OWNER" },
      { workspaceId: workspace.id, userId: admin.id, role: "ADMIN" },
      { workspaceId: workspace.id, userId: author.id, role: "MEMBER" },
      { workspaceId: workspace.id, userId: other.id, role: "MEMBER" },
    ],
  });
  const discussion = await prisma.discussion.create({ data: { workspaceId: workspace.id, authorId: owner.id, title: "Storage", body: "Where should the records live?" } });
  const decision = (question, overrides = {}) => prisma.decision.create({
    data: {
      workspaceId: workspace.id, sourceWorkspaceId: workspace.id, sourceDiscussionId: discussion.id, sourceDiscussionTitle: discussion.title,
      createdById: author.id, createdByLabel: "Author", ownerId: author.id, question, idempotencyKey: randomUUID(), ...overrides,
    },
  });
  return { owner, admin, author, other, outsider, workspace, discussion, decision };
}

const link = (f, from, to, type = "DEPENDS_ON") => ({ workspaceId: f.workspace.id, fromId: from.id, toId: to.id, type });

async function expectCode(promise, code, message) {
  await assert.rejects(promise, (error) => error.code === code && (!message || message.test(error.message)));
}

async function activity(subjectId) {
  return prisma.activityEvent.findMany({ where: { subjectId }, orderBy: { createdAt: "asc" }, select: { kind: true, summary: true } });
}

after(async () => {
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  redis.disconnect();
});

test("a steward links two decisions; both sides show it with their own wording and supersession beside it", async () => {
  const f = await fixture();
  const a = await f.decision("Add read replicas");
  const b = await f.decision("Use PostgreSQL", { createdById: f.other.id, ownerId: f.other.id });
  const c = await f.decision("Use a document store", { createdById: f.other.id, ownerId: f.other.id });
  const old = await f.decision("Use MySQL", { status: "SUPERSEDED" });
  await prisma.decisionSupersession.create({ data: { workspaceId: f.workspace.id, previousDecisionId: old.id, replacementDecisionId: b.id, reason: "PostgreSQL fits better.", authorizedByLabel: "Owner" } });

  const created = await api(f.author.id).decisionLink.add(link(f, a, b));
  assert.equal(created.type, "DEPENDS_ON");
  await api(f.author.id).decisionLink.add(link(f, a, c, "CONFLICTS_WITH"));

  const fromA = await api(f.other.id).decisionLink.list({ workspaceId: f.workspace.id, decisionId: a.id });
  assert.deepEqual(fromA.items.map((item) => [item.label, item.decision.question]), [["Depends on", "Use PostgreSQL"], ["Conflicts with", "Use a document store"]]);
  // The other member stewards B and C, so may remove links to them, but can't link from A.
  assert.equal(fromA.viewer.canLink, false);
  assert.deepEqual(fromA.items.map((item) => item.canRemove), [true, true]);

  const fromB = await api(f.author.id).decisionLink.list({ workspaceId: f.workspace.id, decisionId: b.id });
  assert.deepEqual(fromB.items.map((item) => [item.kind, item.label, item.decision.question]), [
    ["DEPENDS_ON", "Needed by", "Add read replicas"],
    ["REPLACES", "Replaces", "Use MySQL"],
  ]);
  assert.equal(fromB.items[1].linkId, null);
  assert.equal(fromB.items[1].canRemove, false);
  const fromOld = await api(f.author.id).decisionLink.list({ workspaceId: f.workspace.id, decisionId: old.id });
  assert.deepEqual(fromOld.items.map((item) => item.label), ["Replaced by"]);

  // One event per link, on the decision it reads from.
  const events = await activity(a.id);
  assert.deepEqual(events.map((event) => event.kind), ["DECISION_LINKED", "DECISION_LINKED"]);
  assert.equal(events[0].summary.toId, b.id);
  assert.equal(events[0].summary.type, "DEPENDS_ON");
});

test("links to itself, across workspaces and duplicates are refused", async () => {
  const f = await fixture();
  const g = await fixture();
  const a = await f.decision("Add read replicas");
  const b = await f.decision("Use PostgreSQL");
  const elsewhere = await g.decision("Another workspace's decision");

  await expectCode(api(f.author.id).decisionLink.add(link(f, a, a)), "BAD_REQUEST");
  await expectCode(api(f.author.id).decisionLink.add(link(f, a, elsewhere)), "NOT_FOUND");
  await expectCode(api(f.author.id).decisionLink.add({ ...link(f, elsewhere, a), workspaceId: g.workspace.id }), "NOT_FOUND");

  await api(f.author.id).decisionLink.add(link(f, a, b, "RELATES_TO"));
  await expectCode(api(f.author.id).decisionLink.add(link(f, a, b, "RELATES_TO")), "CONFLICT", /already linked that way/);
  // Related to reads the same both ways, so the reverse is the same link.
  await expectCode(api(f.author.id).decisionLink.add(link(f, b, a, "RELATES_TO")), "CONFLICT", /already linked that way/);
  // Another type between the same pair is a different link.
  await api(f.author.id).decisionLink.add(link(f, a, b, "DEPENDS_ON"));
  assert.equal(await prisma.decisionLink.count({ where: { workspaceId: f.workspace.id } }), 2);
  // A deleted decision can't be linked, and its links stop showing.
  await prisma.decision.update({ where: { id: b.id }, data: { deletedAt: new Date() } });
  await expectCode(api(f.author.id).decisionLink.add(link(f, a, b, "CONFLICTS_WITH")), "NOT_FOUND");
  assert.deepEqual((await api(f.author.id).decisionLink.list({ workspaceId: f.workspace.id, decisionId: a.id })).items, []);
});

test("a DEPENDS_ON loop is refused, directly and through other decisions", async () => {
  const f = await fixture();
  const a = await f.decision("A");
  const b = await f.decision("B");
  const c = await f.decision("C");
  await api(f.author.id).decisionLink.add(link(f, a, b));
  await api(f.author.id).decisionLink.add(link(f, b, c));
  await expectCode(api(f.author.id).decisionLink.add(link(f, b, a)), "CONFLICT", /That would make a loop: “A” already depends on this decision\./);
  await expectCode(api(f.author.id).decisionLink.add(link(f, c, a)), "CONFLICT", /loop/);
  // Other types never make a loop.
  await api(f.author.id).decisionLink.add(link(f, c, a, "RELATES_TO"));
  await api(f.author.id).decisionLink.add(link(f, c, a, "CONFLICTS_WITH"));
  assert.equal(await prisma.decisionLink.count({ where: { workspaceId: f.workspace.id, type: "DEPENDS_ON" } }), 2);
});

test("links that would close a loop together are refused when they race", async () => {
  const f = await fixture();
  const a = await f.decision("A");
  const b = await f.decision("B");
  // Directly: A needs B and B needs A at the same time.
  const direct = await Promise.allSettled([
    api(f.author.id).decisionLink.add(link(f, a, b)),
    api(f.owner.id).decisionLink.add(link(f, b, a)),
  ]);
  assert.deepEqual(direct.map((result) => result.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(direct.find((result) => result.status === "rejected").reason.code, "CONFLICT");

  // Through others, with no decision in common: B needs C and D needs A
  // exist; A needs B and C needs D race.
  const g = await fixture();
  const [p, q, r, s] = await Promise.all(["P", "Q", "R", "S"].map((name) => g.decision(name)));
  await api(g.author.id).decisionLink.add(link(g, q, r));
  await api(g.author.id).decisionLink.add(link(g, s, p));
  for (let round = 0; round < 3; round += 1) {
    const results = await Promise.allSettled([
      api(g.author.id).decisionLink.add(link(g, p, q)),
      api(g.owner.id).decisionLink.add(link(g, r, s)),
    ]);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1, "exactly one of the two links is kept");
    await prisma.decisionLink.deleteMany({ where: { workspaceId: g.workspace.id, OR: [{ fromId: p.id, toId: q.id }, { fromId: r.id, toId: s.id }] } });
  }

  // The same link twice at once: one is kept, the other is a duplicate.
  const twice = await Promise.allSettled([1, 2].map(() => api(g.author.id).decisionLink.add(link(g, p, r, "CONFLICTS_WITH"))));
  assert.deepEqual(twice.map((result) => result.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(twice.find((result) => result.status === "rejected").reason.code, "CONFLICT");
});

test("permissions: stewards of either decision add and remove links; others can't", async () => {
  const f = await fixture();
  const mine = await f.decision("Author's decision");
  const theirs = await f.decision("Other's decision", { createdById: f.other.id, ownerId: f.other.id });
  const nobody = await f.decision("Owner's decision", { createdById: f.owner.id, ownerId: f.owner.id });

  // Not a steward of either.
  await expectCode(api(f.other.id).decisionLink.add(link(f, mine, nobody)), "FORBIDDEN");
  await expectCode(api(f.outsider.id).decisionLink.add(link(f, mine, theirs)), "NOT_FOUND");
  await expectCode(api(f.outsider.id).decisionLink.list({ workspaceId: f.workspace.id, decisionId: mine.id }), "NOT_FOUND");
  // A steward of the second decision may link to it from the first.
  const added = await api(f.other.id).decisionLink.add(link(f, mine, theirs));
  // An admin manages every decision.
  const managed = await api(f.admin.id).decisionLink.add(link(f, nobody, theirs, "RELATES_TO"));

  // Removing: a member who stewards neither can't; the outsider can't see it.
  await expectCode(api(f.author.id).decisionLink.remove({ workspaceId: f.workspace.id, linkId: managed.id }), "FORBIDDEN");
  await expectCode(api(f.outsider.id).decisionLink.remove({ workspaceId: f.workspace.id, linkId: added.id }), "NOT_FOUND");
  // A steward of one side removes a link another steward made (FR-30).
  await api(f.author.id).decisionLink.remove({ workspaceId: f.workspace.id, linkId: added.id });
  await expectCode(api(f.author.id).decisionLink.remove({ workspaceId: f.workspace.id, linkId: added.id }), "NOT_FOUND");
  assert.deepEqual((await api(f.other.id).decisionLink.list({ workspaceId: f.workspace.id, decisionId: theirs.id })).items.map((item) => item.decision.id), [nobody.id]);
  // The removal is in the feed, once.
  assert.deepEqual((await activity(mine.id)).map((event) => event.kind), ["DECISION_LINKED", "DECISION_UNLINKED"]);
  // A link id from another workspace is not found here.
  const g = await fixture();
  await expectCode(api(g.owner.id).decisionLink.remove({ workspaceId: g.workspace.id, linkId: managed.id }), "NOT_FOUND");
});

test("a member removed meanwhile can't link, and nothing is written", async () => {
  const f = await fixture();
  const a = await f.decision("A");
  const b = await f.decision("B");
  // The membership is checked inside the transaction: no link, no event.
  await prisma.workspaceMember.delete({ where: { workspaceId_userId: { workspaceId: f.workspace.id, userId: f.author.id } } });
  await expectCode(api(f.author.id).decisionLink.add(link(f, a, b)), "NOT_FOUND");
  assert.equal(await prisma.decisionLink.count({ where: { workspaceId: f.workspace.id } }), 0);
  assert.deepEqual(await activity(a.id), []);
});

test("candidates search by question, exclude the decision itself and say which links exist", async () => {
  const f = await fixture();
  const a = await f.decision("Add read replicas");
  const b = await f.decision("Use PostgreSQL for records");
  const c = await f.decision("Use PostgreSQL extensions");
  const gone = await f.decision("Use PostgreSQL deleted", { deletedAt: new Date() });
  await api(f.author.id).decisionLink.add(link(f, b, a));
  await api(f.author.id).decisionLink.add(link(f, a, c, "RELATES_TO"));

  const found = await api(f.other.id).decisionLink.candidates({ workspaceId: f.workspace.id, decisionId: a.id, query: "postgresql" });
  const byId = new Map(found.items.map((item) => [item.id, item]));
  assert.deepEqual([...byId.keys()].sort(), [b.id, c.id].sort());
  assert.ok(!byId.has(gone.id));
  // B depends on A, so from A it is "needed by".
  assert.deepEqual(byId.get(b.id).linked, ["NEEDED_BY"]);
  assert.deepEqual(byId.get(c.id).linked, ["RELATES_TO"]);
  const all = await api(f.other.id).decisionLink.candidates({ workspaceId: f.workspace.id, decisionId: a.id });
  assert.ok(!all.items.some((item) => item.id === a.id));
  await expectCode(api(f.outsider.id).decisionLink.candidates({ workspaceId: f.workspace.id, decisionId: a.id }), "NOT_FOUND");
});

test("the graph shows decisions with links and supersession between them, filtered, members only", async () => {
  const f = await fixture();
  const a = await f.decision("A", { type: "ADR" });
  const b = await f.decision("B", { status: "DECIDED" });
  const c = await f.decision("C", { status: "SUPERSEDED" });
  const gone = await f.decision("Deleted");
  await api(f.author.id).decisionLink.add(link(f, a, b));
  await api(f.author.id).decisionLink.add(link(f, a, gone, "RELATES_TO"));
  const replaced = await prisma.decisionSupersession.create({ data: { workspaceId: f.workspace.id, previousDecisionId: c.id, replacementDecisionId: b.id, reason: "B replaced C for good.", authorizedByLabel: "Owner" } });
  await prisma.decision.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });

  const graph = await api(f.other.id).decisionInsights.graph({ workspaceId: f.workspace.id });
  assert.deepEqual(graph.nodes.map((node) => node.question).sort(), ["A", "B", "C"]);
  assert.deepEqual(Object.keys(graph.nodes[0]).sort(), ["id", "question", "status", "type"]);
  assert.deepEqual(graph.edges.map((edge) => [edge.type, edge.from, edge.to]).sort(), [
    ["DEPENDS_ON", a.id, b.id],
    ["REPLACES", b.id, c.id],
  ].sort());
  assert.equal(graph.edges.find((edge) => edge.type === "REPLACES").id, replaced.id);
  assert.equal(graph.total, 3);
  assert.equal(graph.truncated, false);

  // Filters: edges only between the decisions shown.
  const adrs = await api(f.other.id).decisionInsights.graph({ workspaceId: f.workspace.id, type: "ADR" });
  assert.deepEqual(adrs.nodes.map((node) => node.id), [a.id]);
  assert.deepEqual(adrs.edges, []);
  const decided = await api(f.other.id).decisionInsights.graph({ workspaceId: f.workspace.id, status: "DECIDED" });
  assert.deepEqual(decided.nodes.map((node) => node.id), [b.id]);
  await expectCode(api(f.outsider.id).decisionInsights.graph({ workspaceId: f.workspace.id }), "NOT_FOUND");
});

test("the graph keeps the 300 most recently updated, shows all on request, and answers fast (NFR-3)", async () => {
  const f = await fixture();
  const base = Date.now() - 3_600_000;
  const rows = Array.from({ length: 1_000 }, (_, index) => ({
    id: `c${suffix().slice(0, 24)}`,
    workspaceId: f.workspace.id, sourceWorkspaceId: f.workspace.id, sourceDiscussionId: f.discussion.id, sourceDiscussionTitle: f.discussion.title,
    createdById: f.author.id, createdByLabel: "Author", question: `Decision ${index}`, idempotencyKey: randomUUID(),
    updatedAt: new Date(base + index * 1_000),
  }));
  await prisma.decision.createMany({ data: rows });
  // 2,000 links pointing from a later decision to an earlier one: no loops.
  const links = [];
  const seen = new Set();
  let seed = 11;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  while (links.length < 2_000) {
    const x = Math.floor(random() * 1_000), y = Math.floor(random() * 1_000);
    if (x === y) continue;
    const [from, to] = x > y ? [rows[x], rows[y]] : [rows[y], rows[x]];
    const type = links.length % 4 === 0 ? "RELATES_TO" : "DEPENDS_ON";
    const key = `${from.id}:${to.id}:${type}`;
    if (seen.has(key)) continue;
    seen.add(key);
    links.push({ workspaceId: f.workspace.id, fromId: from.id, toId: to.id, type, createdByLabel: "Author" });
  }
  await prisma.decisionLink.createMany({ data: links });

  const graph = await api(f.other.id).decisionInsights.graph({ workspaceId: f.workspace.id });
  assert.equal(graph.nodes.length, 300);
  assert.equal(graph.total, 1_000);
  assert.equal(graph.truncated, true);
  // The most recently updated first.
  assert.equal(graph.nodes[0].question, "Decision 999");
  assert.equal(graph.nodes[299].question, "Decision 700");
  const shown = new Set(graph.nodes.map((node) => node.id));
  assert.ok(graph.edges.length > 0);
  assert.ok(graph.edges.every((edge) => shown.has(edge.from) && shown.has(edge.to)));

  const everything = await api(f.other.id).decisionInsights.graph({ workspaceId: f.workspace.id, all: true });
  assert.equal(everything.nodes.length, 1_000);
  assert.equal(everything.edges.length, 2_000);
  assert.equal(everything.truncated, false);

  const timings = [];
  for (let call = 0; call < 20; call += 1) {
    const started = performance.now();
    await api(f.other.id).decisionInsights.graph({ workspaceId: f.workspace.id });
    timings.push(performance.now() - started);
  }
  timings.sort((x, y) => x - y);
  const p95 = timings[Math.ceil(timings.length * 0.95) - 1];
  assert.ok(p95 < 300, `graph p95 ${p95.toFixed(1)} ms should be under 300 ms`);
});
