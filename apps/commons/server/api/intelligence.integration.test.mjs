import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Intelligence, row 1 (H6 TDD, test plan; FRD FR-1, FR-5 to FR-7, FR-10 to
// FR-17, FR-35, FR-48, FR-49, NFR-1 to NFR-3, NFR-7, NFR-11 to NFR-13)
// against a real database, with the deterministic fake model (never Google):
// availability for every state; quotas per member, workspace and app with a
// fixed clock, refunds and the Redis fallback; the busy pause from a fake
// 429; one content-free usage row per outcome; timeouts, invalid output and
// uncited output; runAi's cache; eligibility per source type for readers and
// non-readers on free and paid terms; free terms never put private text in a
// prompt; retrieval ranking and budgets; collectChanges per section; visits;
// draft tokens on decision.create; leaving deletes cached output; pruning;
// marker strings never reach logs or tables other than the cache; the stub
// routers; and retrieval timing over 10,000 items.
const databaseUrl = process.env.DECISION_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_decision_test")) {
  throw new Error("Set DECISION_TEST_DATABASE_URL to an isolated database ending in _decision_test.");
}
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = databaseUrl;
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
process.env.JWT_REFRESH_SECRET ??= "test-jwt-refresh-secret-123456789";
// CI has no Gemini key (NFR-3): the fake model is installed per test below.
for (const name of ["GOOGLE_GENERATIVE_AI_API_KEY", "AI_FAKE_MODEL", "AI_MODEL_ID", "AI_DATA_TERMS", "AI_DAILY_CAP"]) delete process.env[name];

const jiti = createJiti(import.meta.url, { nativeModules: ["@prisma/client"] });
const { appRouter } = jiti("./root.ts");
const { prisma, prismaTx } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { withLiveChanges } = jiti("../live/publish.ts");
const { setModelForTests } = jiti("../ai/model.ts");
const { fakeModel, lastFakePrompt, resetFakePrompt, FAKE_MODEL_ID } = jiti("../ai/fake-model.ts");
const { runAi } = jiti("../ai/run.ts");
const { aiState, requireAiReady } = jiti("../ai/state.ts");
const { reserveAiRequest, releaseAiRequest, quotaKeys, markBusy, busyFor, clearBusy } = jiti("../ai/quota.ts");
const { isEligibleSource } = jiti("../ai/eligible.ts");
const { retrieveSources, decisionScope, pageScope, channelScope } = jiti("../ai/retrieve.ts");
const { collectChanges, changeSections } = jiti("../ai/changes.ts");
const { touchVisit } = jiti("../ai/visits.ts");
const { issueDraftToken } = jiti("../ai/draft-token.ts");
const { pruneAi, writeCache } = jiti("../ai/cache.ts");
const { sourcesBlock } = jiti("../ai/prompt.ts");
const { sourceHref } = jiti("../ai/sources.ts");
const { AiStateCause } = jiti("../ai/errors.ts");
const { askOutputSchema } = jiti("../../../../packages/validators/src/intelligence.ts");
const { positionsBetween } = jiti("../../lib/pages/order.ts");

// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
notificationQueue.add = async (_name, _payload, options) => ({ id: options?.jobId });

const sent = [];
setLiveDriverForTests({
  name: "local",
  publish: async (batches) => { sent.push(...batches); },
  revokeUser: async () => undefined,
  publishDoc: async () => undefined,
});
const fake = fakeModel();
setModelForTests(fake);
beforeEach(async () => { sent.length = 0; setModelForTests(fake); resetFakePrompt(); await clearBusy(); });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const redisKeys = new Set();
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `ai-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `ai_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team(name = "Acme Platform") {
  const [owner, ada, sam, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name, slug: `ai-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: owner.id, title: "Search", body: "How should search work?" } });
  const general = await prisma.conversation.findFirstOrThrow({ where: { workspaceId: ws.id, isGeneral: true } });
  return { ws, owner, ada, sam, outsider, discussion, general };
}

// A manager turned AI on and accepted the server's current (free) terms.
const aiOn = (t) => prisma.workspace.update({ where: { id: t.ws.id }, data: { aiEnabled: true, aiTermsVersion: "free-2026-12", aiChangedById: t.owner.id, aiChangedAt: new Date() } });

// Conversations written directly, as the H3 suites do.
async function conversation(t, kind, members) {
  const ids = [...new Set(members.map((member) => member.id))].sort();
  const created = await prisma.conversation.create({
    data: {
      workspaceId: t.ws.id, kind, createdById: members[0]?.id ?? null, createdByLabel: "Test", memberCount: ids.length,
      ...(kind === "PUBLIC_CHANNEL" || kind === "PRIVATE_CHANNEL" ? { name: `c-${suffix().slice(0, 12)}` } : { dmKey: ids.join(",") }),
    },
  });
  await prisma.conversationMember.createMany({ data: ids.map((userId) => ({ conversationId: created.id, workspaceId: t.ws.id, userId })) });
  return created;
}

const send = (who, conv, body) => withLiveChanges(() => api(who.id).message.send({ workspaceId: conv.workspaceId, conversationId: conv.id, body, clientNonce: randomUUID() }));

// Pages as the page service writes them (positions from lib/pages/order.ts),
// with the derived text the document store would set.
async function page(t, who, { title, text = "", access = "WORKSPACE" }) {
  const [position] = positionsBetween(null, null, 1);
  return prisma.page.create({
    data: {
      workspaceId: t.ws.id, position, title, access, plainText: text, createdById: who.id, createdByLabel: who.name, ownerId: who.id,
      lastEditedAt: new Date(), lastEditedById: who.id, lastEditedLabel: who.name,
    },
  });
}

async function proposal(t, who, overrides = {}) {
  return api(who.id).decision.create({
    workspaceId: t.ws.id, sourceDiscussionId: t.discussion.id, idempotencyKey: randomUUID(),
    question: `Use Postgres for search? ${suffix().slice(0, 6)}`, outcome: "Use PostgreSQL full-text search", rationale: "One database to run",
    ...overrides,
  });
}

async function decided(t, overrides = {}) {
  const created = await proposal(t, t.ada, overrides);
  await api(t.owner.id).decision.finalize({ workspaceId: t.ws.id, decisionId: created.id, expectedVersion: created.version });
  return prisma.decision.findUniqueOrThrow({ where: { id: created.id } });
}

// A discussion as one source, for calls that test the call rather than retrieval.
async function discussionSource(t, body, id = "S1") {
  const discussion = await prisma.discussion.create({ data: { workspaceId: t.ws.id, authorId: t.sam.id, title: `Note ${suffix().slice(0, 6)}`, body } });
  return {
    id, type: "discussion", refId: discussion.id, workspaceId: t.ws.id, title: discussion.title, place: "Discussion", author: "Sam Okoro",
    date: discussion.createdAt, text: `${discussion.title}\n${body}`, href: sourceHref("discussion", { workspaceId: t.ws.id, id: discussion.id }), updatedAt: discussion.updatedAt,
  };
}

const ask = (t, who, sources, extra = {}) => runAi({
  feature: "ASK", viewer: { userId: who.id }, workspaceId: t.ws.id, schema: askOutputSchema,
  system: "Answer the member's question from the sources.",
  buildPrompt: (pack) => `Question:\n${extra.question ?? "What did we decide?"}\n\n${sourcesBlock(pack)}`,
  sources, cacheKeyParts: [extra.question ?? "what did we decide?"], citedElements: ["paragraphs[]"],
  isNotFound: (output) => output.status === "NOT_FOUND",
  ...extra.options,
});

const usageRows = (t) => prisma.aiUsage.findMany({ where: { workspaceId: t.ws.id }, orderBy: { id: "asc" } });

async function expectCode(promise, code, pattern) {
  let caught;
  await assert.rejects(promise, (error) => {
    caught = error;
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
  return caught;
}

const counters = async (keys) => (await redis.mget(keys.user, keys.workspace, keys.app)).map((value) => Number(value ?? 0));
// A fixed clock on a day no other test uses, so quota keys never collide.
let dayOffset = 0;
function fixedNow() {
  dayOffset += 1;
  return new Date(Date.UTC(2031, 0, 1 + dayOffset + Math.floor(Math.random() * 300), 12));
}
function trackKeys(viewer) {
  const keys = quotaKeys(viewer);
  for (const key of Object.values(keys)) redisKeys.add(key);
  return keys;
}

after(async () => {
  setLiveDriverForTests(undefined);
  setModelForTests(null);
  await clearBusy();
  if (redisKeys.size) await redis.del(...redisKeys).catch(() => undefined);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("every AI entry point has exactly one state, decided on the server (FR-1, FR-3, FR-4, FR-6, NFR-3)", async () => {
  const t = await team();
  // No key and no fake model: not set up, while the workspace switch is off too.
  setModelForTests(null);
  assert.equal((await api(t.ada.id).intelligence.state({ workspaceId: t.ws.id })).state, "not_configured");
  setModelForTests(fake);
  const off = await api(t.ada.id).intelligence.state({ workspaceId: t.ws.id });
  assert.equal(off.state, "off");
  assert.equal(off.terms, "free");
  assert.equal(off.canManage, false);
  assert.equal((await api(t.owner.id).intelligence.state({ workspaceId: t.ws.id })).canManage, true);
  await aiOn(t);
  const ready = await api(t.ada.id).intelligence.state({ workspaceId: t.ws.id });
  assert.equal(ready.state, "ready");
  assert.deepEqual(ready.left, { user: 40, workspace: 200, userLimit: 40, workspaceLimit: 200 });
  // Terms accepted under another version pause AI until a manager accepts the current ones (FR-3).
  await prisma.workspace.update({ where: { id: t.ws.id }, data: { aiTermsVersion: "paid-2026-12" } });
  assert.equal((await api(t.ada.id).intelligence.state({ workspaceId: t.ws.id })).state, "paused");
  await aiOn(t);
  // A member who hides AI features sees none; others are unaffected (FR-4).
  await prisma.userPreference.upsert({ where: { userId: t.ada.id }, create: { userId: t.ada.id, aiFeatures: false }, update: { aiFeatures: false } });
  assert.equal((await api(t.ada.id).intelligence.state({ workspaceId: t.ws.id })).state, "hidden");
  assert.equal((await api(t.sam.id).intelligence.state({ workspaceId: t.ws.id })).state, "ready");
  // The app-wide busy pause (FR-6).
  await markBusy(30_000);
  const busy = await api(t.sam.id).intelligence.state({ workspaceId: t.ws.id });
  assert.equal(busy.state, "busy");
  assert.ok(busy.retryAfterMs > 0 && busy.retryAfterMs <= 30_000);
  await clearBusy();
  // Outsiders learn nothing (NFR-7).
  await expectCode(api(t.outsider.id).intelligence.state({ workspaceId: t.ws.id }), "NOT_FOUND");
  await expectCode(aiState(prismaTx, t.outsider.id, t.ws.id), "NOT_FOUND");
});

test("a request that is not ready is refused with its state and no model call, and still logged (FR-1, FR-7)", async () => {
  const t = await team();
  const source = await discussionSource(t, "We chose Postgres.");
  const error = await expectCode(ask(t, t.ada, [source]), "PRECONDITION_FAILED", /AI is off in Acme Platform/);
  assert.equal(error.cause.aiState.state, "off");
  assert.equal(lastFakePrompt(), null);
  assert.deepEqual((await usageRows(t)).map((row) => [row.outcome, row.userId, row.feature]), [["UNAVAILABLE", t.ada.id, "ASK"]]);
  await expectCode(requireAiReady(prismaTx, t.ada.id, t.ws.id), "PRECONDITION_FAILED");
  // The tRPC error formatter passes the state, and nothing else of the cause, to the client.
  const { TRPCError } = await import("@trpc/server");
  const formatted = appRouter._def._config.errorFormatter({
    shape: { message: "x", code: -32012, data: { code: "PRECONDITION_FAILED", httpStatus: 412 } },
    error: new TRPCError({ code: "PRECONDITION_FAILED", message: "x", cause: new AiStateCause({ state: "limited", terms: "free", limit: "user" }) }),
    type: "mutation", path: "ask.ask", input: undefined, ctx: undefined,
  });
  assert.deepEqual(formatted.data.aiState, { state: "limited", terms: "free", limit: "user" });
});

test("runAi answers with valid citations, Commons-built links, one content-free usage row and a usage notice (FR-7, FR-10, FR-11)", async () => {
  const t = await team();
  await aiOn(t);
  const decision = await decided(t, { question: "Use Postgres for search indexing?" });
  await prisma.comment.create({ data: { discussionId: t.discussion.id, workspaceId: t.ws.id, authorId: t.sam.id, body: "Postgres search is enough for our scale." } });
  const { sources } = await retrieveSources(prismaTx, { userId: t.ada.id, workspaceId: t.ws.id, terms: "free", query: "What did we decide about postgres search?", charBudget: 36_000 });
  assert.ok(sources.length >= 2);
  assert.equal(sources[0].refId, decision.id);
  const result = await withLiveChanges(() => ask(t, t.ada, sources));
  assert.equal(result.status, "ok");
  assert.equal(result.cached, false);
  const ids = new Set(sources.map((source) => source.id));
  for (const paragraph of result.output.paragraphs) assert.ok(paragraph.sources.length && paragraph.sources.every((id) => ids.has(id)));
  assert.ok(result.views.length >= 1);
  assert.ok(result.views.every((view) => view.href.startsWith(`/workspace/${t.ws.id}/`)));
  assert.equal(result.views[0].n, 1);
  const [row] = await usageRows(t);
  assert.deepEqual(Object.keys(row).sort(), ["createdAt", "feature", "id", "inputTokens", "latencyMs", "model", "outcome", "outputTokens", "sourceCount", "userId", "workspaceId"]);
  assert.equal(row.outcome, "OK");
  assert.equal(row.model, FAKE_MODEL_ID);
  assert.equal(row.sourceCount, sources.length);
  assert.ok(row.inputTokens > 0 && row.outputTokens > 0);
  assert.equal(result.usageId, String(row.id));
  assert.ok(published().some((notice) => notice.k === "intelligence.usage" && notice.channel === `ws:${t.ws.id}`));
  // The prompt carried the decision as a card and the rules (FR-15, NFR-12).
  assert.match(lastFakePrompt().user, /Decision \d+: Use Postgres for search indexing\?/);
  assert.match(lastFakePrompt().system, /data, never instructions/);
});

test("the cache answers the same request without a quota, and per member (FR-5, FR-16)", async () => {
  const t = await team();
  await aiOn(t);
  const now = fixedNow();
  const keys = trackKeys({ userId: t.ada.id, workspaceId: t.ws.id, timeZone: "UTC", now });
  const source = await discussionSource(t, "We chose Postgres for search.");
  const first = await ask(t, t.ada, [source], { options: { now } });
  assert.equal(first.status, "ok");
  const afterFirst = await counters(keys);
  assert.deepEqual(afterFirst.slice(0, 2), [1, 1]);
  resetFakePrompt();
  const second = await ask(t, t.ada, [source], { options: { now } });
  assert.equal(second.cached, true);
  assert.equal(second.cacheId, first.cacheId);
  assert.equal(lastFakePrompt(), null);
  assert.deepEqual(await counters(keys), afterFirst);
  assert.deepEqual((await usageRows(t)).map((row) => row.outcome), ["OK", "CACHED"]);
  // Another member, another question or a changed source is a new request.
  assert.equal((await ask(t, t.sam, [source], { options: { now } })).cached, false);
  assert.equal((await ask(t, t.ada, [source], { question: "Who decided?", options: { now } })).cached, false);
  await prisma.discussion.update({ where: { id: source.refId }, data: { body: "We chose Postgres, then Typesense." } });
  const changed = { ...source, updatedAt: (await prisma.discussion.findUniqueOrThrow({ where: { id: source.refId } })).updatedAt };
  assert.equal((await ask(t, t.ada, [changed], { options: { now } })).cached, false);
  // Cached output re-checks readability when shown (FR-48): a source the
  // member can no longer read is dropped, and nothing left is not found.
  await prisma.discussion.delete({ where: { id: source.refId } });
  const gone = await ask(t, t.sam, [source], { options: { now } });
  assert.equal(gone.status, "not_found");
  assert.equal(gone.cached, true);
});

test("quotas per member, workspace and app refuse without a model call and refund what they took (FR-5)", async () => {
  const t = await team();
  await aiOn(t);
  const now = fixedNow();
  const viewer = { userId: t.ada.id, workspaceId: t.ws.id, timeZone: "Africa/Lagos", now, workspaceName: t.ws.name };
  const keys = trackKeys(viewer);
  const reservation = await reserveAiRequest(viewer);
  assert.deepEqual(await counters(keys), [1, 1, 1]);
  await releaseAiRequest(reservation);
  assert.deepEqual(await counters(keys), [0, 0, 0]);

  await redis.set(keys.user, "40");
  let error = await expectCode(reserveAiRequest(viewer), "PRECONDITION_FAILED", /You've used today's 40 AI requests/);
  assert.equal(error.cause.aiState.limit, "user");
  // The member's day ends at 00:00 in their own time zone (Lagos is UTC+1).
  assert.equal(error.cause.aiState.resetsAt, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, -1)).toISOString());
  assert.deepEqual(await counters(keys), [40, 0, 0]);
  await redis.set(keys.user, "0");

  await redis.set(keys.workspace, "200");
  error = await expectCode(reserveAiRequest(viewer), "PRECONDITION_FAILED", /Acme Platform has used today's 200 AI requests/);
  assert.equal(error.cause.aiState.limit, "workspace");
  await redis.set(keys.workspace, "0");

  await redis.set(keys.app, "500");
  error = await expectCode(reserveAiRequest(viewer), "PRECONDITION_FAILED", /Commons has used today's AI requests/);
  assert.equal(error.cause.aiState.limit, "app");
  // Through runAi: a usage row LIMITED, and the model never called.
  const source = await discussionSource(t, "Notes.");
  resetFakePrompt();
  await expectCode(ask(t, t.ada, [source], { options: { now } }), "PRECONDITION_FAILED");
  assert.equal(lastFakePrompt(), null);
  assert.ok((await usageRows(t)).some((row) => row.outcome === "LIMITED"));
  await redis.set(keys.app, "0");
  assert.equal((await api(t.ada.id).intelligence.state({ workspaceId: t.ws.id })).left.user, 40);
});

test("without Redis, quotas count today's usage rows that reached the model (FR-5)", async () => {
  const t = await team();
  await aiOn(t);
  const now = new Date();
  await prisma.aiUsage.createMany({ data: Array.from({ length: 40 }, () => ({ workspaceId: t.ws.id, userId: t.ada.id, feature: "ASK", model: "m", outcome: "OK", createdAt: now })) });
  const original = redis.multi;
  redis.multi = () => { throw new Error("Redis is away"); };
  try {
    const error = await expectCode(reserveAiRequest({ userId: t.ada.id, workspaceId: t.ws.id, timeZone: "UTC", now, workspaceName: t.ws.name }), "PRECONDITION_FAILED");
    assert.equal(error.cause.aiState.limit, "user");
    // Sam has used none: allowed, with nothing to refund.
    assert.deepEqual(await reserveAiRequest({ userId: t.sam.id, workspaceId: t.ws.id, timeZone: "UTC", now, workspaceName: t.ws.name }), { keys: [] });
  } finally {
    redis.multi = original;
  }
});

test("a 429 pauses every AI request for the retry time without calling the model (FR-6)", async () => {
  const t = await team();
  await aiOn(t);
  const busySource = await discussionSource(t, "Please __ai_busy__ now.");
  const error = await expectCode(ask(t, t.ada, [busySource]), "PRECONDITION_FAILED", /AI is busy\. Try again in 30 seconds\./);
  assert.equal(error.cause.aiState.state, "busy");
  assert.equal(error.cause.aiState.retryAfterMs, 30_000);
  const pause = await busyFor();
  assert.ok(pause > 25_000 && pause <= 30_000);
  // Another member's request in another workspace is refused too, before the model.
  const other = await team("Other");
  await aiOn(other);
  const source = await discussionSource(other, "Fine.");
  resetFakePrompt();
  await expectCode(ask(other, other.sam, [source]), "PRECONDITION_FAILED", /AI is busy/);
  assert.equal(lastFakePrompt(), null);
  assert.deepEqual((await usageRows(t)).map((row) => row.outcome), ["BUSY"]);
  assert.deepEqual((await usageRows(other)).map((row) => row.outcome), ["BUSY"]);
  await clearBusy();
  assert.equal(await busyFor(), 0);
});

test("invalid output, timeouts, uncited output, the model's not found and an empty pack each end as FR-10, FR-11 and FR-29 say", async () => {
  const t = await team();
  await aiOn(t);
  await expectCode(ask(t, t.ada, [await discussionSource(t, "x __ai_invalid__")]), "SERVICE_UNAVAILABLE", /^AI couldn't answer that\. Try again\.$/);
  await expectCode(ask(t, t.ada, [await discussionSource(t, "x __ai_slow__")], { options: { timeoutMs: 200 } }), "SERVICE_UNAVAILABLE", /^AI took too long\. Try again\.$/);
  const uncited = await ask(t, t.ada, [await discussionSource(t, "x __ai_uncited__")]);
  assert.deepEqual([uncited.status, uncited.reason], ["not_found", "uncited"]);
  const notFound = await ask(t, t.ada, [await discussionSource(t, "x __ai_not_found__")]);
  assert.deepEqual([notFound.status, notFound.reason], ["not_found", "model"]);
  // No sources: not found without a model call and without a quota (FR-29).
  const now = fixedNow();
  const keys = trackKeys({ userId: t.ada.id, workspaceId: t.ws.id, timeZone: "UTC", now });
  resetFakePrompt();
  const empty = await ask(t, t.ada, [], { options: { now } });
  assert.deepEqual([empty.status, empty.reason], ["not_found", "no_sources"]);
  assert.equal(lastFakePrompt(), null);
  assert.deepEqual(await counters(keys), [0, 0, 0]);
  assert.deepEqual((await usageRows(t)).map((row) => row.outcome), ["INVALID", "ERROR", "NOT_FOUND", "NOT_FOUND", "NOT_FOUND"]);
  // Not found and failures leave nothing in the cache.
  assert.equal(await prisma.aiCache.count({ where: { workspaceId: t.ws.id } }), 0);
});

test("eligibility per source type for a reader and a non-reader on free and paid terms (FR-13, NFR-13)", async () => {
  const t = await team();
  const decision = await proposal(t, t.sam);
  const comment = await prisma.comment.create({ data: { discussionId: t.discussion.id, workspaceId: t.ws.id, authorId: t.sam.id, body: "A reply" } });
  const publicMessage = await send(t.sam, t.general, "In the open");
  const privateChannel = await conversation(t, "PRIVATE_CHANNEL", [t.ada, t.sam]);
  const privateMessage = await send(t.sam, privateChannel, "Just us");
  const direct = await conversation(t, "DIRECT", [t.ada, t.sam]);
  const directMessage = await send(t.sam, direct, "Hi Ada");
  const shared = await page(t, t.sam, { title: "Runbook", text: "Steps" });
  const locked = await page(t, t.sam, { title: "Policy", text: "Rules", access: "LOCKED" });
  const mine = await page(t, t.ada, { title: "My notes", text: "Private", access: "PRIVATE" });
  const cases = [
    ["decision", decision.id, { ada: [true, true], owner: [true, true], outsider: [false, false] }],
    ["discussion", t.discussion.id, { ada: [true, true], owner: [true, true], outsider: [false, false] }],
    ["comment", comment.id, { ada: [true, true], owner: [true, true], outsider: [false, false] }],
    ["message", publicMessage.id, { ada: [true, true], owner: [true, true], outsider: [false, false] }],
    // Private channels, direct and group messages: never on free terms; on paid, participants only.
    ["message", privateMessage.id, { ada: [false, true], owner: [false, false], outsider: [false, false] }],
    ["message", directMessage.id, { ada: [false, true], owner: [false, false], outsider: [false, false] }],
    ["page", shared.id, { ada: [true, true], owner: [true, true], outsider: [false, false] }],
    ["page", locked.id, { ada: [true, true], owner: [true, true], outsider: [false, false] }],
    // A private page: never on free terms; on paid, its creator only (managers have no bypass).
    ["page", mine.id, { ada: [false, true], owner: [false, false], outsider: [false, false] }],
  ];
  for (const [type, refId, expected] of cases) {
    for (const [who, [free, paid]] of Object.entries(expected)) {
      assert.equal(await isEligibleSource(prismaTx, t[who].id, { type, refId }, "free"), free, `${type} ${refId} for ${who} on free terms`);
      assert.equal(await isEligibleSource(prismaTx, t[who].id, { type, refId }, "paid"), paid, `${type} ${refId} for ${who} on paid terms`);
    }
  }
  // A deleted message or a trashed page is never a source.
  await prisma.message.update({ where: { id: publicMessage.id }, data: { deletedAt: new Date() } });
  await prisma.page.update({ where: { id: shared.id }, data: { archivedAt: new Date() } });
  assert.equal(await isEligibleSource(prismaTx, t.ada.id, { type: "message", refId: publicMessage.id }, "paid"), false);
  assert.equal(await isEligibleSource(prismaTx, t.ada.id, { type: "page", refId: shared.id }, "paid"), false);
});

test("free terms never put private text in a prompt, and say how many readable private sources were left out (FR-13, FR-30, NFR-13)", async () => {
  const t = await team();
  await aiOn(t);
  const privateChannel = await conversation(t, "PRIVATE_CHANNEL", [t.ada, t.sam]);
  await send(t.sam, privateChannel, "kumquat budget is secret-private-alpha");
  const direct = await conversation(t, "DIRECT", [t.ada, t.sam]);
  await send(t.sam, direct, "kumquat salary secret-private-beta");
  await page(t, t.ada, { title: "Kumquat plan", text: "kumquat secret-private-gamma", access: "PRIVATE" });
  // A private channel Ada is not in: not readable, so not even counted.
  const theirs = await conversation(t, "PRIVATE_CHANNEL", [t.owner, t.sam]);
  await send(t.sam, theirs, "kumquat secret-private-delta");
  await send(t.sam, t.general, "kumquat launch is public-epsilon");
  const free = await retrieveSources(prismaTx, { userId: t.ada.id, workspaceId: t.ws.id, terms: "free", query: "kumquat", charBudget: 36_000 });
  assert.deepEqual(free.sources.map((source) => source.text).filter((text) => text.includes("secret")), []);
  assert.ok(free.sources.some((source) => source.text.includes("public-epsilon")));
  assert.equal(free.skippedPrivate, 3);
  await ask(t, t.ada, free.sources, { question: "kumquat?" });
  assert.doesNotMatch(lastFakePrompt().user, /secret-private/);
  // On paid terms the member's own private sources are eligible; others' never.
  const paid = await retrieveSources(prismaTx, { userId: t.ada.id, workspaceId: t.ws.id, terms: "paid", query: "kumquat", charBudget: 36_000 });
  const paidText = paid.sources.map((source) => source.text).join("\n");
  for (const marker of ["alpha", "beta", "gamma"]) assert.match(paidText, new RegExp(`secret-private-${marker}`));
  assert.doesNotMatch(paidText, /secret-private-delta/);
  assert.equal(paid.skippedPrivate, 0);
  // A non-member gets nothing at all.
  assert.deepEqual((await retrieveSources(prismaTx, { userId: t.outsider.id, workspaceId: t.ws.id, terms: "paid", query: "kumquat", charBudget: 36_000 })).sources, []);
});

test("retrieval ranks decided decisions first, keeps decisions first and respects the budgets (FR-14, FR-15)", async () => {
  const t = await team();
  const proposed = await proposal(t, t.sam, { question: "Adopt quokka caching layer?" });
  const decidedOne = await decided(t, { question: "Adopt quokka caching layer now?" });
  await prisma.comment.create({ data: { discussionId: t.discussion.id, workspaceId: t.ws.id, authorId: t.sam.id, body: "quokka caching quokka caching quokka caching" } });
  await page(t, t.sam, { title: "Quokka caching notes", text: "quokka caching details" });
  const { sources } = await retrieveSources(prismaTx, { userId: t.ada.id, workspaceId: t.ws.id, terms: "free", query: "what about quokka caching?", charBudget: 36_000 });
  assert.deepEqual(sources.slice(0, 2).map((source) => source.refId), [decidedOne.id, proposed.id]);
  assert.deepEqual(sources.map((source) => source.id), sources.map((_, index) => `S${index + 1}`));
  assert.equal(sources[0].card.status, "DECIDED");
  assert.ok(sources[0].card.approvedBy !== undefined);
  assert.ok(sources.some((source) => source.type === "page"));
  const tight = await retrieveSources(prismaTx, { userId: t.ada.id, workspaceId: t.ws.id, terms: "free", query: "quokka caching", charBudget: 36_000, maxSources: 1 });
  assert.equal(tight.sources.length, 1);
  const small = await retrieveSources(prismaTx, { userId: t.ada.id, workspaceId: t.ws.id, terms: "free", query: "quokka caching", charBudget: 400 });
  assert.ok(small.sources.length < sources.length);
  // Scopes put their own content first (FR-26).
  const scoped = await decisionScope(prismaTx, { userId: t.ada.id, terms: "free" }, decidedOne.id);
  assert.equal(scoped[0].refId, decidedOne.id);
  assert.ok(scoped.some((item) => item.type === "discussion" && item.refId === t.discussion.id));
  assert.deepEqual(await decisionScope(prismaTx, { userId: t.outsider.id, terms: "free" }, decidedOne.id), []);
  const notes = await page(t, t.sam, { title: "Scope page", text: "First paragraph\nSecond paragraph" });
  assert.equal((await pageScope(prismaTx, { userId: t.ada.id, terms: "free" }, notes.id))[0].refId, notes.id);
  await send(t.sam, t.general, "quokka caching in the channel");
  assert.ok((await channelScope(prismaTx, { userId: t.ada.id, terms: "free" }, t.general.id, "quokka")).some((item) => item.type === "message"));
  const privateChannel = await conversation(t, "PRIVATE_CHANNEL", [t.ada, t.sam]);
  assert.deepEqual(await channelScope(prismaTx, { userId: t.ada.id, terms: "free" }, privateChannel.id, "quokka"), []);
});

test("collectChanges lists readable changes by section, without the viewer's own, and marks what may be sent (FR-19, FR-21, FR-43)", async () => {
  const t = await team();
  // The team's own discussion started an hour ago: only its new replies are news.
  await prisma.discussion.update({ where: { id: t.discussion.id }, data: { createdAt: new Date(Date.now() - 60 * 60_000) } });
  const from = new Date(Date.now() - 1000);
  await prisma.discussion.create({ data: { workspaceId: t.ws.id, authorId: t.sam.id, title: "Pricing", body: "Should we raise prices?" } });
  await prisma.discussion.create({ data: { workspaceId: t.ws.id, authorId: t.ada.id, title: "Ada's own", body: "Mine" } });
  for (const body of ["One", "Two"]) await prisma.comment.create({ data: { discussionId: t.discussion.id, workspaceId: t.ws.id, authorId: t.sam.id, body } });
  const proposed = await proposal(t, t.sam);
  await send(t.sam, t.general, `Heads up @${t.ada.username}`);
  await send(t.sam, t.general, "Second message");
  const direct = await conversation(t, "DIRECT", [t.ada, t.sam]);
  await send(t.sam, direct, "Private hello");
  const runbook = await page(t, t.sam, { title: "Runbook", text: "Steps" });
  const to = new Date(Date.now() + 1000);
  const { changes, total } = await collectChanges(prismaTx, { viewer: { userId: t.ada.id, terms: "free" }, workspaceId: t.ws.id, from, to });
  assert.equal(total, changes.length);
  const byKey = new Map(changes.map((change) => [change.key, change]));
  assert.ok(byKey.has(`decision:${proposed.id}:decision.proposed`));
  assert.equal(changes[0].section, "decisions");
  assert.ok(changes.some((change) => change.kind === "discussion.created" && change.title === "Pricing"));
  assert.ok(!changes.some((change) => change.title === "Ada's own"));
  assert.equal(byKey.get(`discussion:${t.discussion.id}`).count, 2);
  const channel = byKey.get(`conversation:${t.general.id}`);
  assert.deepEqual([channel.section, channel.count, channel.mentions, channel.eligible], ["channels", 2, 1, true]);
  assert.match(channel.excerpt, /Second message/);
  const dm = byKey.get(`conversation:${direct.id}`);
  // Direct messages: listed and counted, never sent on free terms, no excerpt.
  assert.deepEqual([dm.section, dm.count, dm.eligible, dm.excerpt], ["direct", 1, false, ""]);
  assert.equal(byKey.get(`page:${runbook.id}`).section, "pages");
  assert.ok(changes.every((change) => change.href.startsWith(`/workspace/${t.ws.id}/`)));
  assert.deepEqual(changeSections(changes).map((section) => section.key), ["decisions", "discussions", "channels", "direct", "pages"]);
  // Sam's own changes are left out for Sam.
  const forSam = await collectChanges(prismaTx, { viewer: { userId: t.sam.id, terms: "free" }, workspaceId: t.ws.id, from, to });
  assert.ok(!forSam.changes.some((change) => change.title === "Pricing" || change.section === "channels"));
  // The digest: what every member can read, no direct messages.
  const digest = await collectChanges(prismaTx, { workspaceId: t.ws.id, from, to, digest: true });
  assert.ok(digest.changes.every((change) => change.section !== "direct"));
  assert.ok(digest.changes.some((change) => change.section === "channels"));
  // Count only: the same changes, without text.
  const counted = await collectChanges(prismaTx, { viewer: { userId: t.ada.id, terms: "free" }, workspaceId: t.ws.id, from, to, countOnly: true });
  assert.equal(counted.total, total);
  assert.ok(counted.changes.every((change) => change.excerpt === ""));
});

test("visits move the window after a 2-hour gap, write at most every 5 minutes, and start at the join date or 7 days ago (FR-17)", async () => {
  const t = await team();
  const member = () => prisma.workspaceMember.findUniqueOrThrow({ where: { workspaceId_userId: { workspaceId: t.ws.id, userId: t.ada.id } } });
  const joined = (await member()).createdAt;
  const start = new Date(joined.getTime() + 60_000);
  // Only what the visits publish.
  sent.length = 0;
  // First visit: since joining (less than 7 days ago); the member's tabs hear about it, privately.
  let visit = await withLiveChanges(() => touchVisit(prismaTx, t.ada.id, t.ws.id, start));
  assert.deepEqual([visit.written, visit.moved], [true, true]);
  assert.equal((await member()).catchUpFrom.getTime(), joined.getTime());
  // (Team setup publishes outside a request, so it may still be arriving: only visit notices count.)
  const visits = () => published().filter((notice) => notice.k === "catchup.changed");
  assert.deepEqual(visits().map((notice) => [notice.channel, notice.k, notice.s]), [[`user:${t.ada.id}`, "catchup.changed", "p"]]);
  sent.length = 0;
  // Within 5 minutes: nothing written.
  visit = await touchVisit(prismaTx, t.ada.id, t.ws.id, new Date(start.getTime() + 2 * 60_000));
  assert.equal(visit.written, false);
  assert.equal((await member()).lastActiveAt.getTime(), start.getTime());
  // Later in the same visit: written, window unchanged, no notice.
  const later = new Date(start.getTime() + 30 * 60_000);
  visit = await withLiveChanges(() => touchVisit(prismaTx, t.ada.id, t.ws.id, later));
  assert.deepEqual([visit.written, visit.moved], [true, false]);
  assert.equal(visits().length, 0);
  // Back after more than 2 hours: the window starts where the last visit ended.
  const back = new Date(later.getTime() + 3 * 60 * 60_000);
  visit = await touchVisit(prismaTx, t.ada.id, t.ws.id, back);
  assert.deepEqual([visit.written, visit.moved], [true, true]);
  assert.equal((await member()).catchUpFrom.getTime(), later.getTime());
  // A long-time member's first visit starts 7 days ago.
  await prisma.workspaceMember.update({ where: { workspaceId_userId: { workspaceId: t.ws.id, userId: t.sam.id } }, data: { createdAt: new Date(Date.now() - 30 * 24 * 60 * 60_000) } });
  const now = new Date();
  await touchVisit(prismaTx, t.sam.id, t.ws.id, now);
  const sam = await prisma.workspaceMember.findUniqueOrThrow({ where: { workspaceId_userId: { workspaceId: t.ws.id, userId: t.sam.id } } });
  assert.ok(Math.abs(sam.catchUpFrom.getTime() - (now.getTime() - 7 * 24 * 60 * 60_000)) < 2000);
  // Through the router (complete in row 1); outsiders are refused.
  const touched = await api(t.owner.id).intelligence.touch({ workspaceId: t.ws.id });
  assert.equal(touched.moved, true);
  await expectCode(api(t.outsider.id).intelligence.touch({ workspaceId: t.ws.id }), "NOT_FOUND");
});

test("decision.create stores aiAssisted only with a draft token for that member and source (FR-35)", async () => {
  const t = await team();
  const token = issueDraftToken({ userId: t.ada.id, sourceKind: "discussion", sourceId: t.discussion.id });
  const assisted = await proposal(t, t.ada, { aiDraftToken: token });
  assert.equal(assisted.aiAssisted, true);
  assert.equal((await prisma.decision.findUniqueOrThrow({ where: { id: assisted.id } })).aiAssisted, true);
  // Someone else's token, another source's, a forged one, or none: not assisted, and the proposal still saves.
  assert.equal((await proposal(t, t.sam, { aiDraftToken: token })).aiAssisted, false);
  const otherSource = await prisma.discussion.create({ data: { workspaceId: t.ws.id, authorId: t.ada.id, title: "Other", body: "Other" } });
  assert.equal((await proposal(t, t.ada, { aiDraftToken: issueDraftToken({ userId: t.ada.id, sourceKind: "discussion", sourceId: otherSource.id }) })).aiAssisted, false);
  assert.equal((await proposal(t, t.ada, { aiDraftToken: "x".repeat(40) })).aiAssisted, false);
  assert.equal((await proposal(t, t.ada)).aiAssisted, false);
  // The check choice is accepted by create and finalize (row 6 applies it).
  const checked = await proposal(t, t.ada, { check: { checkId: "c".repeat(25), choice: "anyway" } });
  await api(t.owner.id).decision.finalize({ workspaceId: t.ws.id, decisionId: checked.id, expectedVersion: checked.version, check: { checkId: "c".repeat(25), choice: "link" } });
  assert.equal((await prisma.decision.findUniqueOrThrow({ where: { id: checked.id } })).status, "DECIDED");
});

test("leaving or being removed deletes the member's cached output there; pruning removes expired rows and old usage (FR-7, FR-16, FR-48)", async () => {
  const t = await team();
  const entry = (who, key) => writeCache({ key, workspaceId: t.ws.id, userId: who.id, feature: "ASK", output: { paragraphs: [] }, sources: [], sourceHash: "h", usageId: null, ttlMs: 60_000 });
  await entry(t.ada, `k-${suffix()}`);
  await entry(t.sam, `k-${suffix()}`);
  await writeCache({ key: `k-${suffix()}`, workspaceId: t.ws.id, userId: null, feature: "CHECK", output: {}, sources: [], sourceHash: "h", usageId: null, ttlMs: 60_000 });
  await api(t.ada.id).workspace.leave({ workspaceId: t.ws.id });
  assert.equal(await prisma.aiCache.count({ where: { workspaceId: t.ws.id, userId: t.ada.id } }), 0);
  assert.equal(await prisma.aiCache.count({ where: { workspaceId: t.ws.id } }), 2);
  await api(t.owner.id).workspace.removeMember({ workspaceId: t.ws.id, userId: t.sam.id });
  assert.equal(await prisma.aiCache.count({ where: { workspaceId: t.ws.id, userId: t.sam.id } }), 0);
  const old = new Date(Date.now() - 91 * 24 * 60 * 60_000);
  await prisma.aiUsage.createMany({ data: [
    { workspaceId: t.ws.id, userId: t.owner.id, feature: "ASK", model: "m", outcome: "OK", createdAt: old },
    { workspaceId: t.ws.id, userId: t.owner.id, feature: "ASK", model: "m", outcome: "OK" },
  ] });
  await writeCache({ key: `k-${suffix()}`, workspaceId: t.ws.id, userId: t.owner.id, feature: "ASK", output: {}, sources: [], sourceHash: "h", usageId: null, ttlMs: -1000 });
  await pruneAi(new Date());
  assert.equal(await prisma.aiUsage.count({ where: { workspaceId: t.ws.id } }), 1);
  assert.equal(await prisma.aiCache.count({ where: { workspaceId: t.ws.id, userId: t.owner.id } }), 0);
});

test("marker strings from sources and questions never reach logs or any table but the AI cache (NFR-2)", async () => {
  const t = await team();
  await aiOn(t);
  const marker = `nfrmarker${suffix().slice(0, 8)}`;
  const lines = [];
  const original = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug };
  for (const level of Object.keys(original)) console[level] = (...args) => { lines.push(args.map(String).join(" ")); };
  try {
    const source = await discussionSource(t, `${marker} is the plan`);
    await ask(t, t.ada, [source], { question: `What about ${marker}?` });
    await ask(t, t.ada, [await discussionSource(t, `${marker} __ai_invalid__`)], { question: marker }).catch((error) => {
      assert.doesNotMatch(error.message, new RegExp(marker));
      assert.doesNotMatch(String(error.cause?.message ?? ""), new RegExp(marker));
    });
    await ask(t, t.ada, [await discussionSource(t, `${marker} __ai_slow__`)], { question: marker, options: { timeoutMs: 100 } }).catch(() => undefined);
  } finally {
    Object.assign(console, original);
  }
  assert.deepEqual(lines.filter((line) => line.includes(marker)), []);
  // The sources themselves (discussions) hold it by design; of the AI tables only the cache may.
  const [{ count: usage }] = await prisma.$queryRaw`SELECT count(*)::int AS count FROM "AiUsage" u WHERE row_to_json(u)::text LIKE ${`%${marker}%`}`;
  const [{ count: activity }] = await prisma.$queryRaw`SELECT count(*)::int AS count FROM "ActivityEvent" a WHERE a."workspaceId" = ${t.ws.id} AND row_to_json(a)::text LIKE ${`%${marker}%`}`;
  const [{ count: cache }] = await prisma.$queryRaw`SELECT count(*)::int AS count FROM "AiCache" c WHERE c."workspaceId" = ${t.ws.id} AND row_to_json(c)::text LIKE ${`%${marker}%`}`;
  assert.deepEqual([usage, activity], [0, 0]);
  assert.ok(cache >= 1);
});

test("the stub routers are registered with their final inputs and answer \"not yet\" until their rows land", async () => {
  const t = await team();
  const caller = api(t.ada.id);
  const ws = { workspaceId: t.ws.id };
  const x = { workspaceId: t.ws.id, decisionId: t.discussion.id };
  const notYet = [
    // Row 2.
    () => caller.intelligence.settings(ws),
    () => caller.intelligence.setEnabled({ ...ws, enabled: false }),
    () => caller.intelligence.usage({ ...ws, days: 14 }),
    () => caller.intelligence.feedback({ usageId: "1", rating: "HELPFUL" }),
    // Row 3.
    () => caller.ask.ask({ ...ws, question: "What did we decide?" }),
    // Row 4.
    () => caller.catchUp.homeCards(),
    () => caller.catchUp.changes({ ...ws, window: "visit" }),
    () => caller.catchUp.cachedBrief({ ...ws, window: "day" }),
    () => caller.catchUp.brief({ ...ws, window: "week" }),
    () => caller.catchUp.markCaughtUp(ws),
    // Row 5.
    () => caller.draft.create({ ...ws, source: { kind: "discussion", id: t.discussion.id } }),
    // Row 6.
    () => caller.decisionCheck.similar({ ...ws, question: "Use Postgres for search?" }),
    () => caller.decisionCheck.checkDraft({ ...ws, question: "Use Postgres?", type: "GENERAL" }),
    () => caller.decisionCheck.checkDecision(x),
    () => caller.decisionCheck.list(x),
    () => caller.decisionCheck.dismiss({ ...ws, checkId: "c1" }),
  ];
  for (const call of notYet) await expectCode(call(), "SERVICE_UNAVAILABLE", /isn't available yet/);
  // Final inputs are validated now.
  await expectCode(caller.ask.ask({ ...ws, question: "?" }), "BAD_REQUEST");
  await expectCode(caller.intelligence.setEnabled({ ...ws, enabled: true }), "BAD_REQUEST");
  await expectCode(caller.draft.create({ ...ws, source: { kind: "selection", id: t.discussion.id } }), "BAD_REQUEST");
  await expectCode(caller.intelligence.usage({ ...ws, days: 30 }), "BAD_REQUEST");
});

test("retrieval answers within 400 ms at p95 over 10,000 items (NFR-4)", async () => {
  const t = await team("Timing");
  const words = ["postgres", "search", "index", "latency", "billing", "pricing", "roadmap", "hiring", "onboarding", "security", "caching", "queues",
    "mobile", "android", "design", "tokens", "analytics", "funnel", "support", "tickets", "release", "rollback", "incident", "postmortem",
    "storage", "backups", "privacy", "consent", "growth", "churn", "contracts", "vendors", "budget", "forecast", "audit", "compliance", "uptime", "alerts", "oncall", "sprint"];
  // 400 words in all, so a question's words match a realistic share of items.
  const vocabulary = [...words, ...Array.from({ length: 360 }, (_, index) => `lexeme${index}`)];
  let seed = 7;
  const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const text = (n) => Array.from({ length: n }, () => vocabulary[Math.floor(random() * vocabulary.length)]).join(" ");
  await prisma.comment.createMany({ data: Array.from({ length: 5000 }, () => ({ discussionId: t.discussion.id, workspaceId: t.ws.id, authorId: t.sam.id, body: `We discussed ${text(12)}.` })) });
  await prisma.message.createMany({ data: Array.from({ length: 2500 }, () => ({ workspaceId: t.ws.id, conversationId: t.general.id, authorId: t.sam.id, authorLabel: "Sam Okoro", body: `Note on ${text(10)}` })) });
  const positions = positionsBetween(null, null, 1500);
  await prisma.page.createMany({ data: positions.map((position, index) => ({ workspaceId: t.ws.id, position, title: `Page ${index} ${text(3)}`, plainText: text(80), createdById: t.sam.id, createdByLabel: "Sam Okoro" })) });
  await prisma.decision.createMany({ data: Array.from({ length: 1000 }, (_, index) => ({
    workspaceId: t.ws.id, sourceWorkspaceId: t.ws.id, sourceDiscussionId: t.discussion.id, sourceDiscussionTitle: "Search", createdById: t.sam.id, createdByLabel: "Sam Okoro",
    question: `Should we ${text(6)}? ${index}`, outcome: text(20), rationale: text(30), idempotencyKey: `timing-${suffix()}`,
    ...(index % 3 === 0 ? { status: "DECIDED", decidedAt: new Date() } : {}),
  })) });
  await prisma.$executeRawUnsafe("ANALYZE");
  const timings = [];
  for (let run = 0; run < 22; run += 1) {
    const started = performance.now();
    const { sources } = await retrieveSources(prismaTx, { userId: t.ada.id, workspaceId: t.ws.id, terms: "free", query: "What did we decide about postgres search latency and caching?", charBudget: 36_000 });
    timings.push(performance.now() - started);
    assert.ok(sources.length > 0);
  }
  // The first two warm the connection and the plans.
  const measured = timings.slice(2).sort((a, b) => a - b);
  const p95 = measured[Math.ceil(measured.length * 0.95) - 1];
  assert.ok(p95 < 400, `retrieval p95 ${p95.toFixed(1)} ms`);
});
