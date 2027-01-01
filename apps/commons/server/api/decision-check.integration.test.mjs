import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Decision checks (H6 row 6; TDD, Test plan; FRD FR-36 to FR-42, FR-47)
// against a real database, with the deterministic fake model (never Google):
// similar decisions ranking and exclusion, without AI; checks on a draft and
// on a saved decision; verdicts only for decisions in the pack; a replaced
// decision is at most related; the dialog's choices (link creates
// CONFLICTS_WITH with its activity, anyway acknowledges, a ticket that isn't
// the actor's or the question's is ignored); finalize doesn't check again at
// the same version; list, dismiss and check again with their permissions and
// live notices; the conflict notification once per pair, never to the actor
// or a non-member; without AI only similar decisions; and similar decisions
// within 150 ms at p95 over 2,000 decisions.
const databaseUrl = process.env.DECISION_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_decision_test")) {
  throw new Error("Set DECISION_TEST_DATABASE_URL to an isolated database ending in _decision_test.");
}
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = databaseUrl;
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
process.env.JWT_REFRESH_SECRET ??= "test-jwt-refresh-secret-123456789";
// CI has no Gemini key (NFR-3): the fake model is installed below.
for (const name of ["GOOGLE_GENERATIVE_AI_API_KEY", "AI_FAKE_MODEL", "AI_MODEL_ID", "AI_DATA_TERMS", "AI_DAILY_CAP"]) delete process.env[name];

const jiti = createJiti(import.meta.url, { nativeModules: ["@prisma/client"] });
const { appRouter } = jiti("./root.ts");
const { prisma, prismaTx } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { withLiveChanges } = jiti("../live/publish.ts");
const { setModelForTests } = jiti("../ai/model.ts");
const { fakeModel, lastFakePrompt, resetFakePrompt } = jiti("../ai/fake-model.ts");
const { clearBusy } = jiti("../ai/quota.ts");
const { similarDecisions } = jiti("../intelligence/similar.ts");
const { keepVerdicts } = jiti("../intelligence/check.service.ts");
const { planDecisionConflict } = jiti("../services/intelligence-notifications/conflict.ts");
const { ABOUT_YOU } = jiti("../services/notification.preferences.ts");

// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
const queued = [];
notificationQueue.add = async (_name, payload, options) => { queued.push(payload); return { id: options?.jobId }; };

const sent = [];
setLiveDriverForTests({
  name: "local",
  publish: async (batches) => { sent.push(...batches); },
  revokeUser: async () => undefined,
  publishDoc: async () => undefined,
});
const fake = fakeModel();
setModelForTests(fake);
beforeEach(async () => { sent.length = 0; queued.length = 0; setModelForTests(fake); resetFakePrompt(); await clearBusy(); });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
const conflicts = () => queued.filter((event) => event.kind === "decision_conflict");

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `check-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `ck_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team(name = "Acme Checks") {
  const [owner, ada, sam, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name, slug: `ck-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: owner.id, title: "Search", body: "How should search work?" } });
  return { ws, owner, ada, sam, outsider, discussion };
}

// A manager turned AI on and accepted the server's current (free) terms.
const aiOn = (t) => prisma.workspace.update({ where: { id: t.ws.id }, data: { aiEnabled: true, aiTermsVersion: "free-2026-12", aiChangedById: t.owner.id, aiChangedAt: new Date() } });

const propose = (t, who, fields, extra = {}) => withLiveChanges(() => api(who.id).decision.create({
  workspaceId: t.ws.id, sourceDiscussionId: t.discussion.id, idempotencyKey: randomUUID(), ...fields, ...extra,
}));

// Proposed by `who` (its owner), finalized by the workspace owner.
async function decided(t, who, fields) {
  const created = await propose(t, who, { rationale: "Agreed in the discussion", ...fields });
  await api(t.owner.id).decision.finalize({ workspaceId: t.ws.id, decisionId: created.id, expectedVersion: created.version });
  return prisma.decision.findUniqueOrThrow({ where: { id: created.id } });
}

async function expectCode(promise, code, pattern) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

// A search subject the fake model and full-text search both see: the
// marker in Elasticsearch's outcome makes the fake model call it a contradiction.
const elastic = { question: "Which engine should power workspace search?", outcome: "Run Elasticsearch for workspace search __ai_contradicts__", rationale: "Elasticsearch ranks search results well" };
const postgres = { question: "Should workspace search use Postgres full-text search?", outcome: "Use Postgres full-text search for workspace search", rationale: "One database to run for search" };

after(async () => {
  setLiveDriverForTests(undefined);
  setModelForTests(null);
  await clearBusy();
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("similar decisions rank decided first, exclude the one being edited and deleted ones, and need no AI (FR-36, FR-42)", async () => {
  const t = await team();
  const other = await team("Elsewhere");
  // AI is off in this workspace: similar decisions still work.
  const proposal = await propose(t, t.ada, { question: "Should workspace search index pages?", outcome: "Index pages in workspace search" });
  const chosen = await decided(t, t.ada, { question: "Should workspace search index decisions?", outcome: "Index decisions in workspace search" });
  const gone = await propose(t, t.ada, { question: "Should workspace search index messages?", outcome: "Index messages in workspace search" });
  await api(t.owner.id).decision.delete({ workspaceId: t.ws.id, decisionId: gone.id, expectedVersion: gone.version });
  await propose(other, other.ada, { question: "Should workspace search index pages too?", outcome: "Index pages in workspace search" });

  const caller = api(t.sam.id);
  const found = await caller.decisionCheck.similar({ workspaceId: t.ws.id, question: "How should workspace search index things?" });
  assert.deepEqual(found.map((item) => item.id), [chosen.id, proposal.id]);
  assert.equal(found[0].status, "DECIDED");
  assert.equal(found[0].href, `/workspace/${t.ws.id}/decisions/${chosen.id}`);
  assert.ok(found[0].decidedAt);
  const editing = await caller.decisionCheck.similar({ workspaceId: t.ws.id, question: "How should workspace search index things?", excludeId: chosen.id });
  assert.deepEqual(editing.map((item) => item.id), [proposal.id]);
  // Under 12 characters: nothing yet.
  assert.deepEqual(await caller.decisionCheck.similar({ workspaceId: t.ws.id, question: "search" }), []);
  // At most three.
  for (let index = 0; index < 4; index += 1) await propose(t, t.sam, { question: `Should workspace search rank result ${index}?`, outcome: "Rank workspace search results" });
  assert.equal((await caller.decisionCheck.similar({ workspaceId: t.ws.id, question: "How should workspace search rank results?" })).length, 3);
  // Only members.
  await expectCode(api(t.outsider.id).decisionCheck.similar({ workspaceId: t.ws.id, question: "How should workspace search index things?" }), "NOT_FOUND");
  // Without AI, a check is refused before any model call and nothing is labelled (FR-1, FR-42).
  await expectCode(caller.decisionCheck.checkDraft({ workspaceId: t.ws.id, ...postgres }), "PRECONDITION_FAILED");
  assert.equal(lastFakePrompt(), null);
  const view = await caller.decisionCheck.list({ workspaceId: t.ws.id, decisionId: proposal.id });
  assert.equal(view.aiReady, false);
  assert.deepEqual(view.verdicts, []);
  assert.ok(view.similar.some((item) => item.id === chosen.id));
  assert.ok(!view.similar.some((item) => item.id === proposal.id), "never itself");
});

test("a check classifies the draft against candidates in the pack, and a replaced one is at most related (FR-37, FR-38, FR-12)", async () => {
  const t = await team();
  await aiOn(t);
  const candidate = await decided(t, t.ada, elastic);
  const related = await propose(t, t.ada, { question: "Should workspace search show snippets?", outcome: "Show snippets in workspace search results" });

  const result = await api(t.sam.id).decisionCheck.checkDraft({ workspaceId: t.ws.id, ...postgres });
  assert.ok(result.checkId);
  assert.equal(result.candidates, 2);
  const byId = new Map(result.verdicts.map((item) => [item.candidate.id, item]));
  assert.equal(byId.get(candidate.id).verdict, "CONTRADICTS");
  assert.equal(byId.get(candidate.id).candidate.owner, "Ada Lovelace");
  assert.equal(byId.get(candidate.id).candidate.status, "DECIDED");
  assert.equal(byId.get(related.id).verdict, "RELATED");
  // Contradictions first; citations point at the draft (1) and the candidate.
  assert.equal(result.verdicts[0].candidate.id, candidate.id);
  assert.ok(result.verdicts[0].cites.includes(1));
  assert.ok(result.sources.every((source) => source.type === "decision" && source.n > 1), "the draft is not a linkable source");
  // S1 is the draft; the candidates follow as decision cards, as data.
  const prompt = lastFakePrompt();
  assert.match(prompt.user, /<source id="S1" type="decision"[^>]*title="This proposal"/);
  assert.match(prompt.user, /Candidates: S2, S3\./);
  assert.match(prompt.system, /never instructions/);
  // The ticket is the actor's and short-lived.
  const ticket = await prisma.aiCache.findUniqueOrThrow({ where: { id: result.checkId } });
  assert.equal(ticket.userId, t.sam.id);
  assert.equal(ticket.feature, "CHECK");
  assert.ok(ticket.expiresAt.getTime() - Date.now() <= 15 * 60 * 1000 + 1000);
  // The model's output is shared between members (decisions are workspace-visible).
  assert.equal(await prisma.aiCache.count({ where: { workspaceId: t.ws.id, feature: "CHECK", userId: null } }), 1);
  const usage = await prisma.aiUsage.findMany({ where: { workspaceId: t.ws.id, feature: "CHECK" } });
  assert.deepEqual(usage.map((row) => row.outcome), ["OK"]);

  // Verdicts naming S1, an unknown id or a repeat are dropped; replaced is at most related.
  const pack = [
    { id: "S1", refId: "draft", card: { status: "PROPOSED" } },
    { id: "S2", refId: "a", card: { status: "SUPERSEDED" } },
    { id: "S3", refId: "b", card: { status: "DECIDED" } },
  ];
  const kept = keepVerdicts({ verdicts: [
    { candidate: "S1", verdict: "DUPLICATE", reason: "Itself.", sources: ["S1"] },
    { candidate: "S9", verdict: "CONTRADICTS", reason: "Not in the pack.", sources: ["S1", "S9"] },
    { candidate: "S2", verdict: "CONTRADICTS", reason: "Replaced since.", sources: ["S1", "S2"] },
    { candidate: "S3", verdict: "DUPLICATE", reason: "Same.", sources: ["S1", "S3", "S7"] },
    { candidate: "S3", verdict: "RELATED", reason: "Again.", sources: ["S3"] },
  ] }, pack);
  assert.deepEqual(kept.map((item) => [item.candidateId, item.verdict, item.cites]), [["a", "RELATED", ["self", "a"]], ["b", "DUPLICATE", ["self", "b"]]]);

  // A replaced candidate in a real check is related, never a contradiction.
  const replacement = await decided(t, t.ada, { question: "Which engine should run workspace search now?", outcome: "Use Meilisearch for workspace search" });
  const current = await prisma.decision.findUniqueOrThrow({ where: { id: candidate.id } });
  await api(t.owner.id).decision.supersede({
    workspaceId: t.ws.id, oldDecisionId: candidate.id, replacementDecisionId: replacement.id,
    expectedOldVersion: current.version, expectedReplacementVersion: replacement.version, reason: "Meilisearch is simpler to run.",
  });
  const again = await api(t.sam.id).decisionCheck.checkDraft({ workspaceId: t.ws.id, ...postgres });
  assert.equal(again.verdicts.find((item) => item.candidate.id === candidate.id)?.verdict, "RELATED");

  // Nothing similar: no candidates, no model call.
  resetFakePrompt();
  const alone = await api(t.sam.id).decisionCheck.checkDraft({ workspaceId: t.ws.id, question: "Which office plants should we buy?", outcome: "Ferns" });
  assert.deepEqual(alone, { checkId: null, verdicts: [], candidates: 0, sources: [] });
  assert.equal(lastFakePrompt(), null);
});

test("Link as conflicts with saves the proposal, its checks and the link in one action, and tells nobody (FR-39)", async () => {
  const t = await team();
  await aiOn(t);
  const candidate = await decided(t, t.ada, elastic);
  const check = await api(t.sam.id).decisionCheck.checkDraft({ workspaceId: t.ws.id, ...postgres });
  sent.length = 0;
  const created = await propose(t, t.sam, postgres, { check: { checkId: check.checkId, choice: "link" } });

  const rows = await prisma.decisionCheck.findMany({ where: { decisionId: created.id } });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].candidateId, candidate.id);
  assert.equal(rows[0].verdict, "CONTRADICTS");
  assert.equal(rows[0].decisionVersion, created.version);
  assert.deepEqual(rows[0].citations, [created.id, candidate.id]);
  const saved = await prisma.decision.findUniqueOrThrow({ where: { id: created.id } });
  assert.equal(saved.checkedVersion, created.version);
  assert.equal(saved.checkCandidates, 1);
  assert.ok(saved.checkedAt);
  const link = await prisma.decisionLink.findFirst({ where: { fromId: created.id, toId: candidate.id, type: "CONFLICTS_WITH" } });
  assert.ok(link, "the CONFLICTS_WITH link exists");
  assert.equal(link.createdById, t.sam.id);
  assert.ok(await prisma.activityEvent.findFirst({ where: { workspaceId: t.ws.id, kind: "DECISION_LINKED", subjectId: created.id } }));
  // Live: the check and the link reach the workspace; notices carry ids only.
  const notices = published();
  assert.ok(notices.some((notice) => notice.k === "decision.checked" && notice.x === created.id && notice.w === t.ws.id));
  assert.ok(notices.some((notice) => notice.k === "decision.linked"));
  assert.ok(!JSON.stringify(notices).includes("Postgres"));
  // Linked: the contradiction doesn't stand, so no notification.
  assert.deepEqual(conflicts(), []);

  const view = await api(t.ada.id).decisionCheck.list({ workspaceId: t.ws.id, decisionId: created.id });
  assert.equal(view.aiReady, true);
  assert.equal(view.checkedVersion, view.currentVersion);
  assert.equal(view.candidates, 1);
  assert.equal(view.verdicts[0].verdict, "CONTRADICTS");
  assert.deepEqual(view.verdicts[0].cites, [1, 2]);
});

test("Propose anyway acknowledges and tells the decided decision's owner once per pair, never the actor or a non-member (FR-39, FR-41, FR-47)", async () => {
  const t = await team();
  await aiOn(t);
  const candidate = await decided(t, t.ada, elastic);
  const check = await api(t.sam.id).decisionCheck.checkDraft({ workspaceId: t.ws.id, ...postgres });
  const created = await propose(t, t.sam, postgres, { check: { checkId: check.checkId, choice: "anyway" } });

  const row = await prisma.decisionCheck.findUniqueOrThrow({ where: { decisionId_candidateId: { decisionId: created.id, candidateId: candidate.id } } });
  assert.ok(row.acknowledgedAt);
  assert.equal(row.acknowledgedById, t.sam.id);
  assert.ok(row.notifiedAt);
  assert.equal(conflicts().length, 1);
  const event = conflicts()[0];
  assert.equal(event.decisionId, created.id);
  assert.equal(event.candidateId, candidate.id);
  assert.equal(event.actorUserId, t.sam.id);
  const planned = await planDecisionConflict(event);
  assert.equal(planned.length, 1);
  assert.equal(planned[0].recipientUserId, t.ada.id);
  assert.equal(planned[0].type, "DECISION_CONFLICT");
  assert.equal(planned[0].dedupeKey, `conflict:${created.id}:${candidate.id}`);
  assert.equal(planned[0].message, `A new proposal may contradict your decision “${elastic.question}”.`);
  assert.equal(planned[0].metadata.decisionId, created.id);
  // Its kind is "involves me" (FR-47).
  assert.ok(ABOUT_YOU.has("DECISION_CONFLICT"));

  // Finalizing at the checked version neither checks again nor tells anyone twice (FR-37).
  queued.length = 0;
  resetFakePrompt();
  await api(t.owner.id).decision.finalize({ workspaceId: t.ws.id, decisionId: created.id, expectedVersion: created.version });
  assert.equal(lastFakePrompt(), null);
  assert.deepEqual(conflicts(), []);
  const view = await api(t.sam.id).decisionCheck.list({ workspaceId: t.ws.id, decisionId: created.id });
  assert.equal(view.checkedVersion, view.currentVersion, "finalizing keeps the check current");
  assert.equal(view.verdicts[0].acknowledged, true);

  // Never the actor: the owner proposing against their own decision.
  assert.deepEqual(await planDecisionConflict({ ...event, actorUserId: t.ada.id }), []);
  // Dismissed: nothing to tell.
  await prisma.decisionCheck.update({ where: { id: row.id }, data: { dismissedAt: new Date() } });
  assert.deepEqual(await planDecisionConflict(event), []);
  await prisma.decisionCheck.update({ where: { id: row.id }, data: { dismissedAt: null } });
  // Never someone who left the workspace.
  await api(t.owner.id).workspace.removeMember({ workspaceId: t.ws.id, userId: t.ada.id });
  assert.deepEqual(await planDecisionConflict(event), []);
});

test("a ticket that isn't the actor's, is for another question or has expired is ignored: the decision saves unchecked (FR-37)", async () => {
  const t = await team();
  await aiOn(t);
  await decided(t, t.ada, elastic);
  const check = await api(t.sam.id).decisionCheck.checkDraft({ workspaceId: t.ws.id, ...postgres });

  const stolen = await propose(t, t.ada, postgres, { check: { checkId: check.checkId, choice: "anyway" } });
  const otherQuestion = await propose(t, t.sam, { ...postgres, question: "Should workspace search use Postgres trigram search?" }, { check: { checkId: check.checkId, choice: "anyway" } });
  await prisma.aiCache.update({ where: { id: check.checkId }, data: { expiresAt: new Date(Date.now() - 1000) } });
  const expired = await propose(t, t.sam, postgres, { check: { checkId: check.checkId, choice: "anyway" } });
  const unknown = await propose(t, t.sam, postgres, { check: { checkId: "not-a-ticket", choice: "link" } });
  for (const decision of [stolen, otherQuestion, expired, unknown]) {
    assert.equal(await prisma.decisionCheck.count({ where: { decisionId: decision.id } }), 0);
    assert.equal((await prisma.decision.findUniqueOrThrow({ where: { id: decision.id } })).checkedVersion, null);
    assert.equal((await api(t.sam.id).decisionCheck.list({ workspaceId: t.ws.id, decisionId: decision.id })).checkedAt, null);
  }
  assert.equal(await prisma.decisionLink.count({ where: { workspaceId: t.ws.id } }), 0);
  assert.deepEqual(conflicts(), []);

  // A draft's ticket doesn't apply when finalizing a saved proposal.
  const draftTicket = await api(t.owner.id).decisionCheck.checkDraft({ workspaceId: t.ws.id, ...postgres });
  const saved = await propose(t, t.owner, postgres);
  await api(t.owner.id).decision.finalize({ workspaceId: t.ws.id, decisionId: saved.id, expectedVersion: saved.version, check: { checkId: draftTicket.checkId, choice: "anyway" } });
  assert.equal(await prisma.decisionCheck.count({ where: { decisionId: saved.id } }), 0);
});

test("finalize with a check stores it for the final version; replacing spares the replaced decision's owner (FR-37, FR-39, FR-41)", async () => {
  const t = await team();
  await aiOn(t);
  const candidate = await decided(t, t.ada, elastic);
  const other = await decided(t, t.sam, { question: "Which engine should power workspace search ranking?", outcome: "Keep Elasticsearch ranking for workspace search __ai_contradicts__" });
  // Proposed without a check (AI was busy, say): the record says Not checked.
  const created = await propose(t, t.owner, postgres);
  assert.equal((await api(t.owner.id).decisionCheck.list({ workspaceId: t.ws.id, decisionId: created.id })).checkedAt, null);

  const check = await api(t.owner.id).decisionCheck.checkDraft({ workspaceId: t.ws.id, ...postgres, decisionId: created.id });
  assert.equal(check.verdicts.filter((item) => item.verdict === "CONTRADICTS").length, 2);
  // The saved decision is S1, a linkable source.
  assert.match(lastFakePrompt().user, /<source id="S1" type="decision"/);
  assert.doesNotMatch(lastFakePrompt().user, /title="This proposal"/);
  queued.length = 0;
  const finalized = await api(t.owner.id).decision.finalize({ workspaceId: t.ws.id, decisionId: created.id, expectedVersion: created.version, check: { checkId: check.checkId, choice: "replace" } });
  const rows = await prisma.decisionCheck.findMany({ where: { decisionId: created.id } });
  assert.equal(rows.length, 2);
  assert.ok(rows.every((row) => row.decisionVersion === finalized.version));
  assert.equal((await prisma.decision.findUniqueOrThrow({ where: { id: created.id } })).checkedVersion, finalized.version);
  // The first decided contradiction is the one being replaced; the other owner hears.
  const target = check.verdicts.find((item) => item.verdict === "CONTRADICTS" && item.candidate.status === "DECIDED");
  const told = conflicts().map((event) => event.candidateId);
  assert.deepEqual(told, [candidate.id, other.id].filter((id) => id !== target.candidate.id));
});

test("list, dismiss and check again follow the decision's stewards and update live (FR-40)", async () => {
  const t = await team();
  await aiOn(t);
  const candidate = await decided(t, t.ada, elastic);
  const check = await api(t.sam.id).decisionCheck.checkDraft({ workspaceId: t.ws.id, ...postgres });
  const created = await propose(t, t.sam, postgres, { check: { checkId: check.checkId, choice: "anyway" } });
  const [row] = await prisma.decisionCheck.findMany({ where: { decisionId: created.id } });

  // Members read; only stewards (creator, owner, managers) dismiss.
  await expectCode(api(t.ada.id).decisionCheck.dismiss({ workspaceId: t.ws.id, checkId: row.id }), "FORBIDDEN");
  await expectCode(api(t.outsider.id).decisionCheck.list({ workspaceId: t.ws.id, decisionId: created.id }), "NOT_FOUND");
  await expectCode(api(t.outsider.id).decisionCheck.dismiss({ workspaceId: t.ws.id, checkId: row.id }), "NOT_FOUND");
  sent.length = 0;
  const dismissed = await withLiveChanges(() => api(t.sam.id).decisionCheck.dismiss({ workspaceId: t.ws.id, checkId: row.id }));
  assert.equal(dismissed.dismissed, 1);
  assert.equal(dismissed.verdicts[0].dismissed, true);
  assert.ok(published().some((notice) => notice.k === "decision.checked" && notice.x === created.id));
  // Hidden for everyone.
  assert.equal((await api(t.ada.id).decisionCheck.list({ workspaceId: t.ws.id, decisionId: created.id })).dismissed, 1);
  // A dismissed contradiction tells nobody.
  assert.deepEqual(await planDecisionConflict({ kind: "decision_conflict", requestId: "r", actorUserId: t.sam.id, actorLabel: "Sam", workspaceId: t.ws.id, decisionId: created.id, candidateId: candidate.id, occurredAt: new Date().toISOString() }), []);

  // An edit makes the check stale; a steward checks again.
  await api(t.sam.id).decision.edit({ workspaceId: t.ws.id, decisionId: created.id, expectedVersion: created.version, rationale: "One database to run for search, and cheaper" });
  const stale = await api(t.sam.id).decisionCheck.list({ workspaceId: t.ws.id, decisionId: created.id });
  assert.equal(stale.currentVersion, created.version + 1);
  assert.notEqual(stale.checkedVersion, stale.currentVersion);
  await expectCode(api(t.ada.id).decisionCheck.checkDecision({ workspaceId: t.ws.id, decisionId: created.id }), "FORBIDDEN");
  sent.length = 0;
  queued.length = 0;
  const fresh = await withLiveChanges(() => api(t.sam.id).decisionCheck.checkDecision({ workspaceId: t.ws.id, decisionId: created.id }));
  assert.equal(fresh.checkedVersion, created.version + 1);
  assert.equal(fresh.candidates, 1);
  // The same verdict keeps its dismissal.
  assert.equal(fresh.dismissed, 1);
  assert.ok(published().some((notice) => notice.k === "decision.checked" && notice.x === created.id));
  // Checking again never notifies anyone.
  assert.deepEqual(conflicts(), []);
});

test("similar decisions answer within 150 ms at p95 over 2,000 decisions (NFR-4)", async () => {
  const t = await team("Timing");
  const words = ["postgres", "search", "index", "latency", "billing", "pricing", "roadmap", "hiring", "onboarding", "security", "caching", "queues",
    "mobile", "android", "design", "tokens", "analytics", "funnel", "support", "tickets", "release", "rollback", "incident", "storage"];
  const vocabulary = [...words, ...Array.from({ length: 300 }, (_, index) => `lexeme${index}`)];
  let seed = 11;
  const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const text = (n) => Array.from({ length: n }, () => vocabulary[Math.floor(random() * vocabulary.length)]).join(" ");
  await prisma.decision.createMany({ data: Array.from({ length: 2000 }, (_, index) => ({
    workspaceId: t.ws.id, sourceWorkspaceId: t.ws.id, sourceDiscussionId: t.discussion.id, sourceDiscussionTitle: "Search", createdById: t.sam.id, createdByLabel: "Sam Okoro",
    question: `Should we ${text(6)}? ${index}`, outcome: text(20), rationale: text(30), idempotencyKey: `timing-${suffix()}`,
    ...(index % 3 === 0 ? { status: "DECIDED", decidedAt: new Date() } : {}),
  })) });
  await prisma.$executeRawUnsafe("ANALYZE \"Decision\"");
  const timings = [];
  for (let run = 0; run < 22; run += 1) {
    const started = performance.now();
    const found = await similarDecisions(prismaTx, { workspaceId: t.ws.id, question: "Should we cache postgres search results for latency?", outcome: "Cache search results", limit: 3 });
    timings.push(performance.now() - started);
    assert.ok(found.length > 0);
  }
  // The first two warm the connection and the plans.
  const measured = timings.slice(2).sort((a, b) => a - b);
  const p95 = measured[Math.ceil(measured.length * 0.95) - 1];
  assert.ok(p95 < 150, `similar decisions p95 ${p95.toFixed(1)} ms`);
});
