import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Intelligence settings, row 2 (H6 TDD, test plan; FRD F1, F2, FR-1 to FR-4,
// FR-8, FR-9, FR-49) against a real database, with the deterministic fake
// model installed as "configured" (never Google): the manager turns AI on
// with the acknowledgement and the server's terms, members are refused,
// turning off deletes the workspace's cached output in the same
// transaction, every change writes one activity event and its live notice,
// new terms pause AI until accepted, member preferences, the usage summary,
// and feedback (upsert, reasons, ownership, no text).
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
const { prisma } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { withLiveChanges } = jiti("../live/publish.ts");
const { setModelForTests } = jiti("../ai/model.ts");
const { fakeModel } = jiti("../ai/fake-model.ts");
const { clearBusy } = jiti("../ai/quota.ts");
const { writeCache } = jiti("../ai/cache.ts");
const { recordAiUsage } = jiti("../ai/usage.ts");
const { disclosureLines } = jiti("../../lib/ai/disclosure.ts");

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
beforeEach(async () => { sent.length = 0; setModelForTests(fake); await clearBusy(); });

const CURRENT_TERMS = "free-2026-12";
const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `ai-settings-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}
// A mutation as a request: its live notices are published once it succeeds.
const live = (call) => withLiveChanges(call);

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `ais_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team(name = "Acme Platform") {
  const [owner, admin, ada, outsider] = await Promise.all(["Olu Owner", "Amara Admin", "Ada Lovelace", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name, slug: `ais-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: admin.id, role: "ADMIN" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  return { ws, owner, admin, ada, outsider };
}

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

const turnOn = (t, who = t.owner) => live(() => api(who.id).intelligence.setEnabled({ workspaceId: t.ws.id, enabled: true, acceptTerms: true }));
const turnOff = (t, who = t.owner) => live(() => api(who.id).intelligence.setEnabled({ workspaceId: t.ws.id, enabled: false }));
const aiEvents = (t) => prisma.activityEvent.findMany({ where: { workspaceId: t.ws.id, kind: { in: ["AI_ENABLED", "AI_DISABLED"] } }, orderBy: { createdAt: "asc" } });

// A cached output written as runAi writes it.
const cached = (t, userId, feature = "ASK") => writeCache({
  key: `test-${suffix()}`, workspaceId: t.ws.id, userId, feature, output: { status: "ANSWERED", paragraphs: [] },
  sources: [], sourceHash: "h", usageId: null, ttlMs: 15 * 60 * 1000,
});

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

test("every member reads the switch's state; outsiders learn nothing (FR-1, F1.1, NFR-3)", async () => {
  const t = await team();
  const view = await api(t.ada.id).intelligence.settings({ workspaceId: t.ws.id });
  assert.equal(view.enabled, false);
  assert.equal(view.state.state, "off");
  assert.equal(view.configured, true);
  assert.equal(view.canManage, false);
  assert.equal(view.termsVersion, null);
  assert.equal(view.currentTermsVersion, CURRENT_TERMS);
  assert.equal(view.changedBy, null);
  assert.deepEqual(view.disclosure, disclosureLines("free"));
  assert.ok(view.disclosure.some((line) => /never private channels, direct messages or private pages/.test(line)));
  assert.equal((await api(t.admin.id).intelligence.settings({ workspaceId: t.ws.id })).canManage, true);
  await expectCode(api(t.outsider.id).intelligence.settings({ workspaceId: t.ws.id }), "NOT_FOUND");

  // Without a key the settings explain it, and nothing can be turned on (NFR-3).
  setModelForTests(null);
  const unset = await api(t.owner.id).intelligence.settings({ workspaceId: t.ws.id });
  assert.equal(unset.configured, false);
  assert.equal(unset.state.state, "not_configured");
  await expectCode(api(t.owner.id).intelligence.setEnabled({ workspaceId: t.ws.id, enabled: true, acceptTerms: true }), "PRECONDITION_FAILED", /isn't set up/);
  assert.equal((await prisma.workspace.findUniqueOrThrow({ where: { id: t.ws.id } })).aiEnabled, false);
});

test("a manager turns AI on with the acknowledgement; members and outsiders cannot (FR-2, FR-49)", async () => {
  const t = await team();
  // The acknowledgement is required.
  await expectCode(api(t.owner.id).intelligence.setEnabled({ workspaceId: t.ws.id, enabled: true }), "BAD_REQUEST");
  await expectCode(api(t.owner.id).intelligence.setEnabled({ workspaceId: t.ws.id, enabled: true, acceptTerms: false }), "BAD_REQUEST");
  // Members and outsiders are refused, and nothing changes.
  await expectCode(api(t.ada.id).intelligence.setEnabled({ workspaceId: t.ws.id, enabled: true, acceptTerms: true }), "FORBIDDEN");
  await expectCode(api(t.outsider.id).intelligence.setEnabled({ workspaceId: t.ws.id, enabled: true, acceptTerms: true }), "FORBIDDEN");
  assert.deepEqual(await aiEvents(t), []);

  const before = Date.now();
  const view = await turnOn(t, t.admin);
  assert.equal(view.enabled, true);
  assert.equal(view.termsVersion, CURRENT_TERMS);
  assert.equal(view.state.state, "ready");
  assert.equal(view.changedBy, "Amara Admin");
  assert.ok(Date.parse(view.changedAt) >= before - 1000);
  const stored = await prisma.workspace.findUniqueOrThrow({ where: { id: t.ws.id } });
  assert.deepEqual([stored.aiEnabled, stored.aiTermsVersion, stored.aiChangedById], [true, CURRENT_TERMS, t.admin.id]);

  // One AI_ENABLED event on the workspace, and its live notice on the workspace channel.
  const events = await aiEvents(t);
  assert.deepEqual(events.map((event) => [event.kind, event.subjectType, event.subjectId, event.actorUserId]), [["AI_ENABLED", "WORKSPACE", t.ws.id, t.admin.id]]);
  assert.equal(events[0].summary.renewedTerms, false);
  assert.ok(published().some((notice) => notice.k === "intelligence.changed" && notice.channel === `ws:${t.ws.id}`));
  assert.equal((await api(t.ada.id).intelligence.state({ workspaceId: t.ws.id })).state, "ready");

  // It shows in the activity feed, under Members.
  const feed = await api(t.ada.id).activity.listByWorkspace({ workspaceId: t.ws.id, filter: "members" });
  assert.ok(feed.items.some((item) => item.kind === "AI_ENABLED" && item.available));

  // Asking again changes nothing and writes no second event.
  sent.length = 0;
  await turnOn(t);
  assert.equal((await aiEvents(t)).length, 1);
  assert.equal(published().filter((notice) => notice.k === "intelligence.changed").length, 0);
  assert.equal((await prisma.workspace.findUniqueOrThrow({ where: { id: t.ws.id } })).aiChangedById, t.admin.id);
});

test("turning AI off deletes the workspace's cached output in the same change, and only that (FR-2, FR-16, FR-49)", async () => {
  const t = await team();
  const other = await team("Other Co");
  await turnOn(t);
  await turnOn(other);
  await cached(t, t.ada.id);
  await cached(t, null, "DIGEST");
  await cached(other, other.ada.id);
  await expectCode(api(t.ada.id).intelligence.setEnabled({ workspaceId: t.ws.id, enabled: false }), "FORBIDDEN");
  assert.equal(await prisma.aiCache.count({ where: { workspaceId: t.ws.id } }), 2);

  sent.length = 0;
  const view = await turnOff(t);
  assert.equal(view.enabled, false);
  assert.equal(view.state.state, "off");
  assert.equal(view.changedBy, "Olu Owner");
  // The accepted terms stay on record; the switch is what is off.
  const stored = await prisma.workspace.findUniqueOrThrow({ where: { id: t.ws.id } });
  assert.deepEqual([stored.aiEnabled, stored.aiTermsVersion], [false, CURRENT_TERMS]);
  assert.equal(await prisma.aiCache.count({ where: { workspaceId: t.ws.id } }), 0);
  assert.equal(await prisma.aiCache.count({ where: { workspaceId: other.ws.id } }), 1);
  assert.deepEqual((await aiEvents(t)).map((event) => event.kind), ["AI_ENABLED", "AI_DISABLED"]);
  assert.ok(published().some((notice) => notice.k === "intelligence.changed" && notice.channel === `ws:${t.ws.id}`));
  assert.equal((await api(t.ada.id).intelligence.state({ workspaceId: t.ws.id })).state, "off");

  // Off again is a no-op.
  await turnOff(t);
  assert.equal((await aiEvents(t)).length, 2);
});

test("new server terms pause AI until a manager accepts them (FR-3)", async () => {
  const t = await team();
  await turnOn(t);
  // The workspace accepted older terms.
  await prisma.workspace.update({ where: { id: t.ws.id }, data: { aiTermsVersion: "free-2025-06" } });
  const paused = await api(t.ada.id).intelligence.settings({ workspaceId: t.ws.id });
  assert.equal(paused.state.state, "paused");
  assert.equal(paused.enabled, true);
  assert.notEqual(paused.termsVersion, paused.currentTermsVersion);
  assert.equal((await api(t.ada.id).intelligence.state({ workspaceId: t.ws.id })).state, "paused");
  await expectCode(api(t.ada.id).intelligence.setEnabled({ workspaceId: t.ws.id, enabled: true, acceptTerms: true }), "FORBIDDEN");

  const accepted = await turnOn(t);
  assert.equal(accepted.termsVersion, CURRENT_TERMS);
  assert.equal(accepted.state.state, "ready");
  const events = await aiEvents(t);
  assert.equal(events.length, 2);
  assert.equal(events[1].summary.renewedTerms, true);
  assert.equal(events[1].summary.termsVersion, CURRENT_TERMS);
});

test("member preferences hide AI entry points and the digest summary, live across their tabs (FR-4)", async () => {
  const t = await team();
  await turnOn(t);
  const defaults = await api(t.ada.id).preferences.get();
  assert.deepEqual([defaults.aiFeatures, defaults.aiDigest], [true, true]);

  sent.length = 0;
  const saved = await live(() => api(t.ada.id).preferences.update({ aiFeatures: false }));
  assert.deepEqual([saved.aiFeatures, saved.aiDigest], [false, true]);
  assert.ok(published().some((notice) => notice.k === "preferences.changed" && notice.channel === `user:${t.ada.id}`));
  // A personal change never reaches a workspace channel.
  assert.ok(!published().some((notice) => notice.k === "preferences.changed" && notice.channel.startsWith("ws:")));
  assert.equal((await api(t.ada.id).intelligence.state({ workspaceId: t.ws.id })).state, "hidden");
  assert.equal((await api(t.owner.id).intelligence.state({ workspaceId: t.ws.id })).state, "ready");
  // The switch itself still reads as on for her.
  assert.equal((await api(t.ada.id).intelligence.settings({ workspaceId: t.ws.id })).state.state, "ready");

  const digest = await live(() => api(t.ada.id).preferences.update({ aiFeatures: true, aiDigest: false }));
  assert.deepEqual([digest.aiFeatures, digest.aiDigest], [true, false]);
  assert.equal((await api(t.ada.id).intelligence.state({ workspaceId: t.ws.id })).state, "ready");
});

test("managers see usage by day and feature and the helpful share; members cannot (FR-8)", async () => {
  const t = await team();
  await turnOn(t);
  const empty = await api(t.owner.id).intelligence.usage({ workspaceId: t.ws.id, days: 14 });
  assert.deepEqual(empty, { today: { requests: 0, limit: 200 }, days: [], helpfulShare: null, ratings: 0 });

  const row = (userId, feature, outcome) => recordAiUsage({ workspaceId: t.ws.id, userId, feature, model: "fake", outcome, inputTokens: 100, outputTokens: 20, sourceCount: 3 });
  const ask1 = await row(t.ada.id, "ASK", "OK");
  const ask2 = await row(t.ada.id, "ASK", "NOT_FOUND");
  await row(t.ada.id, "ASK", "CACHED");
  await row(t.owner.id, "CATCH_UP", "OK");
  // Refusals are not use.
  await row(t.ada.id, "ASK", "LIMITED");
  await row(t.ada.id, "DRAFT", "BUSY");
  // Older than the window: left out.
  const old = await row(t.ada.id, "ASK", "OK");
  await prisma.aiUsage.update({ where: { id: old }, data: { createdAt: new Date(Date.now() - 20 * 24 * 60 * 60 * 1000) } });

  await api(t.ada.id).intelligence.feedback({ usageId: String(ask1), rating: "HELPFUL" });
  await api(t.ada.id).intelligence.feedback({ usageId: String(ask2), rating: "NOT_HELPFUL", reason: "MISSING_SOURCE" });

  await expectCode(api(t.ada.id).intelligence.usage({ workspaceId: t.ws.id, days: 14 }), "FORBIDDEN");
  await expectCode(api(t.outsider.id).intelligence.usage({ workspaceId: t.ws.id, days: 14 }), "FORBIDDEN");
  const summary = await api(t.admin.id).intelligence.usage({ workspaceId: t.ws.id, days: 14 });
  // Today: requests that reached the model; a cached answer is not one (FR-5).
  assert.deepEqual(summary.today, { requests: 3, limit: 200 });
  const today = new Date().toISOString().slice(0, 10);
  assert.deepEqual(summary.days.map((day) => [day.day, day.feature, day.requests]).sort(), [[today, "ASK", 3], [today, "CATCH_UP", 1]]);
  assert.equal(summary.helpfulShare, 0.5);
  assert.equal(summary.ratings, 2);
});

test("feedback: once per output and member, changeable, own or shared outputs only, never text (FR-9)", async () => {
  const t = await team();
  await turnOn(t);
  const own = await recordAiUsage({ workspaceId: t.ws.id, userId: t.ada.id, feature: "ASK", model: "fake", outcome: "OK" });
  const shared = await recordAiUsage({ workspaceId: t.ws.id, userId: null, feature: "DIGEST", model: "fake", outcome: "OK" });
  const refused = await recordAiUsage({ workspaceId: t.ws.id, userId: t.ada.id, feature: "ASK", model: "fake", outcome: "LIMITED" });

  sent.length = 0;
  const first = await live(() => api(t.ada.id).intelligence.feedback({ usageId: String(own), rating: "NOT_HELPFUL", reason: "WRONG" }));
  assert.deepEqual(first, { rating: "NOT_HELPFUL", reason: "WRONG" });
  assert.ok(published().some((notice) => notice.k === "intelligence.usage" && notice.channel === `ws:${t.ws.id}`));
  // Changing it keeps one row; a reason only goes with Not helpful.
  const changed = await api(t.ada.id).intelligence.feedback({ usageId: String(own), rating: "HELPFUL", reason: "OTHER" });
  assert.deepEqual(changed, { rating: "HELPFUL", reason: null });
  const rows = await prisma.aiFeedback.findMany({ where: { usageId: own } });
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].userId, rows[0].workspaceId, rows[0].feature, rows[0].rating, rows[0].reason], [t.ada.id, t.ws.id, "ASK", "HELPFUL", null]);
  // The row holds ids, a rating and a reason, nothing else.
  assert.deepEqual(Object.keys(rows[0]).sort(), ["createdAt", "feature", "id", "rating", "reason", "updatedAt", "usageId", "userId", "workspaceId"]);

  // Someone else's output, a refused request, an unknown id: all "unknown".
  await expectCode(api(t.owner.id).intelligence.feedback({ usageId: String(own), rating: "HELPFUL" }), "NOT_FOUND", /Unknown AI output/);
  await expectCode(api(t.ada.id).intelligence.feedback({ usageId: String(refused), rating: "HELPFUL" }), "NOT_FOUND");
  await expectCode(api(t.ada.id).intelligence.feedback({ usageId: "999999999999", rating: "HELPFUL" }), "NOT_FOUND");
  await expectCode(api(t.ada.id).intelligence.feedback({ usageId: "not-a-number", rating: "HELPFUL" }), "BAD_REQUEST");
  // A shared output (the digest brief): each member rates it once; outsiders cannot.
  await api(t.ada.id).intelligence.feedback({ usageId: String(shared), rating: "HELPFUL" });
  await api(t.owner.id).intelligence.feedback({ usageId: String(shared), rating: "NOT_HELPFUL", reason: "NOT_USEFUL" });
  assert.equal(await prisma.aiFeedback.count({ where: { usageId: shared } }), 2);
  await expectCode(api(t.outsider.id).intelligence.feedback({ usageId: String(shared), rating: "HELPFUL" }), "NOT_FOUND");
  // A member who left can no longer rate their old outputs.
  await api(t.owner.id).workspace.removeMember({ workspaceId: t.ws.id, userId: t.ada.id });
  await expectCode(api(t.ada.id).intelligence.feedback({ usageId: String(own), rating: "NOT_HELPFUL" }), "NOT_FOUND");
});
