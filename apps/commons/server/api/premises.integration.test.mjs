import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";

import createJiti from "jiti";

// Public Premises, row A4, against a real database: what the migration's
// constraints hold, who may call the curator's procedures (FR-17), and the
// stub routers. Later rows change the stub expectations. What the curator's
// procedures do is in premise-curator.integration.test.mjs.
const databaseUrl = process.env.DECISION_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_decision_test")) {
  throw new Error("Set DECISION_TEST_DATABASE_URL to an isolated database ending in _decision_test.");
}
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = databaseUrl;
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-123456789";

const jiti = createJiti(import.meta.url, { nativeModules: ["@prisma/client"] });
const { appRouter } = jiti("./root.ts");
const { env } = jiti("../env.ts");
const { prisma } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { notificationQueue } = jiti("../queue/notification.queue.ts");
const { CURATOR_TWO_STEP } = jiti("../premises/curator.ts");

setRateLimitStore({ limit: async () => ({ success: true }) });

const suffix = () => randomUUID().replaceAll("-", "");
const userIds = [];
const premiseIds = [];
// Numbers no premise file uses, different in each run.
let number = 500_000 + Math.floor(Math.random() * 400_000);

function api(userId) {
  return appRouter.createCaller({
    user: userId ? { id: userId } : null, requestId: `prem-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}
async function user(name, data = {}) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `pr_${unique.slice(0, 20)}`, name, ...data } });
  userIds.push(created.id);
  return created;
}
async function decisionRow(status = "DECIDED") {
  const owner = await user("Maya Okafor");
  const workspace = await prisma.workspace.create({ data: { name: "Acme", slug: `pr-${suffix().slice(0, 20)}`, ownerId: owner.id, members: { create: { userId: owner.id, role: "OWNER" } } } });
  const decision = await prisma.decision.create({ data: { workspaceId: workspace.id, sourceDiscussionTitle: "Runtime", createdById: owner.id, createdByLabel: "Maya Okafor", ownerId: owner.id, question: "Which runtime?", status, idempotencyKey: suffix() } });
  return { owner, workspace, decision, at: { workspaceId: workspace.id, decisionId: decision.id } };
}
async function premiseRow(data = {}) {
  const created = await prisma.premise.create({ data: { number: number++, answer: "NO_LONGER", statement: "Node 20 gets security fixes", content: {}, contentHash: suffix(), sourceUrl: "https://nodejs.org/", ...data } });
  premiseIds.push(created.id);
  return created;
}
const changeRow = (premise, data = {}) => prisma.premiseChange.create({ data: { premiseId: premise.id, fromAnswer: "HOLDS", toAnswer: "NO_LONGER", changedOn: new Date("2026-04-30"), summary: "It ended.", sourceUrl: "https://nodejs.org/", fanOutAt: new Date(Date.now() + 600_000), ...data } });
const refused = (promise, label) => assert.rejects(promise, (error) => {
  assert.match(`${error.code} ${error.message} ${JSON.stringify(error.meta ?? {})} ${error.cause?.message ?? ""}`, /P2002|P2003|P2004|P2010|P2039|constraint/i, label);
  return true;
}, label);

after(async () => {
  env.PREMISE_CURATORS = undefined;
  await prisma.workspace.deleteMany({ where: { ownerId: { in: userIds } } });
  await prisma.premise.deleteMany({ where: { id: { in: premiseIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("decisions and reasons written without the new columns read as before", async () => {
  const { at, decision } = await decisionRow();
  const [id] = [suffix()];
  await prisma.$executeRaw`INSERT INTO "DecisionAssumption" ("id", "workspaceId", "decisionId", "position", "text", "state", "updatedAt") VALUES (${id}, ${at.workspaceId}, ${at.decisionId}, 0, 'A private reason', 'FAILED', now())`;
  const row = await prisma.decisionAssumption.findUniqueOrThrow({ where: { id } });
  assert.deepEqual([row.premiseId, row.acknowledgedAt, row.failedByChangeId, decision.reopenedAt], [null, null, null, null]);
  // Many private reasons on one decision: the new unique index ignores them.
  await prisma.decisionAssumption.create({ data: { ...at, position: 1, text: "Another" } });
});

test("a linked reason: one for each premise, and nothing acknowledged while it holds (FR-29, FR-30)", async () => {
  const { at } = await decisionRow();
  const premise = await premiseRow();
  const reason = await prisma.decisionAssumption.create({ data: { ...at, position: 0, text: "Node 20 gets security fixes", premiseId: premise.id } });
  await refused(prisma.decisionAssumption.create({ data: { ...at, position: 1, text: "Again", premiseId: premise.id } }), "linked twice");
  const set = (data) => prisma.decisionAssumption.update({ where: { id: reason.id }, data });
  await refused(set({ acknowledgedAt: new Date() }), "acknowledged while holding");
  await refused(set({ failedByChangeId: "change" }), "failed by a change while holding");
  await set({ state: "FAILED", acknowledgedAt: new Date(), failedByChangeId: "change" });
  await refused(set({ state: "HOLDING" }), "holds again without clearing");
  await set({ state: "HOLDING", acknowledgedAt: null, failedByChangeId: null });
  await refused(prisma.premise.delete({ where: { id: premise.id } }), "a premise in use is not deleted");
});

test("one open finding for each premise, also when two checks race (FR-13)", async () => {
  const premise = await premiseRow({ answer: "HOLDS" });
  const open = () => prisma.premiseFinding.create({ data: { premiseId: premise.id, before: { sha: "a" }, observed: { sha: "b" } } });
  const results = await Promise.allSettled([open(), open(), open()]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  const first = results.find((result) => result.status === "fulfilled").value;
  const settle = (data) => prisma.premiseFinding.update({ where: { id: first.id }, data });
  await refused(settle({ status: "CONFIRMED" }), "settled without a time");
  await refused(settle({ status: "REJECTED", settledAt: new Date() }), "rejected without a reason");
  await settle({ status: "REJECTED", settledAt: new Date(), rejectReason: "WORDING" });
  await open();
});

test("a change moves the answer, and a correction gives its reason", async () => {
  const premise = await premiseRow();
  await refused(changeRow(premise, { toAnswer: "HOLDS" }), "no move");
  await refused(changeRow(premise, { fanOutAt: new Date(Date.now() - 600_000) }), "reopens before it was confirmed");
  await refused(changeRow(premise, { correctedAt: new Date() }), "corrected without a reason");
  const change = await changeRow(premise, { findingId: suffix() });
  await refused(changeRow(premise, { findingId: change.findingId }), "a finding is settled once");
  await refused(premiseRow({ number: premise.number }), "a number is used once");
  await refused(premiseRow({ status: "PUBLISHED" }), "published without a time");
  await refused(premiseRow({ sourceUrl: "http://nodejs.org/" }), "not https");
});

test("a decision reopens once for each change, and closes with an outcome (FR-33, FR-36)", async () => {
  const { at, owner } = await decisionRow();
  const premise = await premiseRow();
  const change = await changeRow(premise);
  const reopen = (data) => prisma.decisionReopening.create({ data: { ...at, premiseId: premise.id, cause: "It ended.", ...data } });
  const first = await reopen({ premiseChangeId: change.id });
  await refused(reopen({ premiseChangeId: change.id }), "the same change again");
  // Already false when imported: no change to name, and still only once.
  await reopen({});
  await refused(reopen({}), "the import again");
  const close = (data) => prisma.decisionReopening.update({ where: { id: first.id }, data: { closedAt: new Date(), closedById: owner.id, closedByLabel: "Maya Okafor", ...data } });
  await refused(close({}), "closed without an outcome");
  await refused(close({ outcome: "KEPT", reason: " " }), "kept without a reason");
  await close({ outcome: "KEPT", reason: "The customer only runs Node 20." });
  await refused(prisma.premiseChange.delete({ where: { id: change.id } }), "a change that reopened something stays");
});

test("one notice for each premise on a decision; relying needs a note (FR-60, FR-67)", async () => {
  const { at } = await decisionRow("PROPOSED");
  const premise = await premiseRow();
  const notice = (data) => prisma.decisionPremiseNotice.create({ data: { ...at, premiseId: premise.id, field: "outcome", matched: "Node 20", ...data } });
  await refused(notice({ matched: "x".repeat(121) }), "too long");
  await refused(notice({ answer: "RELIED", answeredAt: new Date() }), "relied without a note");
  await refused(notice({ answer: "NOT_ABOUT" }), "answered without a time");
  const saved = await notice({});
  await refused(notice({}), "the same premise again");
  await prisma.decisionPremiseNotice.update({ where: { id: saved.id }, data: { answer: "RELIED", note: "They only run Node 20.", answeredAt: new Date() } });
  // It goes with its decision; the premise stays.
  await prisma.decision.delete({ where: { id: at.decisionId } });
  assert.equal(await prisma.decisionPremiseNotice.count({ where: { id: saved.id } }), 0);
  assert.ok(await prisma.premise.findUnique({ where: { id: premise.id } }));
});

test("only listed accounts with two-step sign-in reach the curator's procedures (FR-17)", async () => {
  const { owner, workspace } = await decisionRow();
  const on = { totpSecret: "sealed", totpEnabledAt: new Date() };
  const [curator, withoutTwoStep, closed, guest, admin] = [await user("Cleo Curator", on), await user("No Two Step"), await user("Closed", { ...on, closedAt: new Date() }), await user("Gus Guest", on), await user("Amy Admin", on)];
  await prisma.workspaceMember.createMany({ data: [{ workspaceId: workspace.id, userId: guest.id, role: "GUEST" }, { workspaceId: workspace.id, userId: admin.id, role: "ADMIN" }] });
  await prisma.user.update({ where: { id: owner.id }, data: on });

  const names = Object.keys(appRouter._def.procedures).filter((path) => path.startsWith("premiseCurator.")).map((path) => path.split(".")[1]);
  assert.ok(names.length >= 13);
  // No input is given: an outsider must not learn from a validation error that a procedure exists.
  const call = (who, name, input) => api(who?.id).premiseCurator[name](input).then(() => "OK", (error) => `${error.code}: ${error.message}`);

  env.PREMISE_CURATORS = undefined;
  for (const name of names) for (const who of [curator, owner, admin, guest]) assert.equal(await call(who, name), "NOT_FOUND: Not found.", `${name} with nobody listed`);

  env.PREMISE_CURATORS = `${curator.id}, ${withoutTwoStep.id}, ${closed.id}`;
  for (const name of names) {
    // The workspace's creator, an admin, a guest and a closed account get the same answer.
    for (const who of [owner, admin, guest, closed]) assert.equal(await call(who, name), "NOT_FOUND: Not found.", name);
    assert.equal(await call(withoutTwoStep, name), `FORBIDDEN: ${CURATOR_TWO_STEP}`, name);
    assert.match(await call(null, name), /^UNAUTHORIZED/, name);
  }
  assert.equal(await call(curator, "queue"), "OK");
  assert.match(await call(curator, "publish"), /^BAD_REQUEST/);
  assert.match(await call(curator, "publish", { number: 999_999, contentHash: "hash" }), /^NOT_FOUND: There is no premise/);

  // Turned off again: the right goes at once.
  await prisma.user.update({ where: { id: curator.id }, data: { totpSecret: null, totpEnabledAt: null } });
  assert.match(await call(curator, "queue"), /^FORBIDDEN/);
  // One malformed entry: nobody.
  await prisma.user.update({ where: { id: curator.id }, data: on });
  env.PREMISE_CURATORS = `${curator.id},everyone`;
  assert.equal(await call(curator, "queue"), "NOT_FOUND: Not found.");
});

test("the other procedures are registered and refuse until their rows land", async () => {
  const { at, owner } = await decisionRow();
  const me = api(owner.id);
  const notYet = { code: "SERVICE_UNAVAILABLE" };
  // Without an account.
  await assert.rejects(api(null).premise.search({}), notYet);
  await assert.rejects(api(null).premise.byNumber({ number: 31 }), notYet);
  await assert.rejects(api(null).premise.useTargets({}), { code: "UNAUTHORIZED" });
  await assert.rejects(api(null).reasons.list({ workspaceId: at.workspaceId }), { code: "UNAUTHORIZED" });
  await assert.rejects(me.premise.useTargets({}), notYet);
  await assert.rejects(me.reasons.list({ workspaceId: at.workspaceId }), notYet);
  await assert.rejects(me.decision.linkPremise({ ...at, expectedVersion: 1, number: 31, text: "Redis is BSD licensed" }), notYet);
  await assert.rejects(me.decision.unlinkPremise({ ...at, expectedVersion: 1, assumptionId: at.decisionId }), notYet);
  await assert.rejects(me.decision.answerNotice({ ...at, expectedVersion: 1, number: 31, answer: "NOT_ABOUT" }), notYet);
  await assert.rejects(me.decision.keep({ ...at, expectedVersion: 1, reason: "Still right" }), notYet);
  await assert.rejects(me.decision.recheck(at), notYet);
});

test("a reason or an answer that nothing saves yet is refused, and the decision is untouched", async () => {
  const { at, owner } = await decisionRow("PROPOSED");
  const me = api(owner.id);
  const notYet = { code: "SERVICE_UNAVAILABLE" };
  const before = await prisma.decision.count({ where: { workspaceId: at.workspaceId } });
  await assert.rejects(me.decision.create({ workspaceId: at.workspaceId, sourceDiscussionId: at.decisionId, question: "Which one?", idempotencyKey: suffix(), reasons: [{ text: "Node 20 gets security fixes" }] }), notYet);
  await assert.rejects(me.decision.edit({ ...at, expectedVersion: 1, question: "Changed?", premiseAnswers: [{ number: 60, answer: "NOT_ABOUT" }] }), notYet);
  await assert.rejects(me.decisionDetails.setAssumptions({ ...at, expectedVersion: 1, assumptions: [{ text: "Node 20 gets security fixes", premise: 60 }] }), notYet);
  assert.equal(await prisma.decision.count({ where: { workspaceId: at.workspaceId } }), before);
  assert.equal((await prisma.decision.findUniqueOrThrow({ where: { id: at.decisionId } })).question, "Which runtime?");
});
