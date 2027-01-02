import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Presence, do not disturb, status and typing (real time TDD, test plan; FRD
// FR-30 to FR-34, NFR-10) against a real database and Redis: the Redis
// mirror and its expiry, what others see (active, away, do not disturb),
// statuses and their expiry, the typing throttle and its audience (private
// conversations never reach a workspace channel), @here's active people, and
// the pagehide beacon's checks.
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
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { presenceService, presenceKey, typingKey, statusExpiry, DND_IN_PAST, DND_TOO_FAR } = jiti("../services/presence.service.ts");
const { endOfToday } = jiti("../../lib/realtime/zoned.ts");
const { sameOrigin } = jiti("../realtime/same-origin.ts");
const { POST: beacon } = jiti("../../app/api/realtime/presence/route.ts");
// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
notificationQueue.add = async (_name, _payload, options) => ({ id: options.jobId });

const sent = [];
setLiveDriverForTests({ name: "local", publish: async (batches) => { sent.push(...batches); }, revokeUser: async () => undefined });
beforeEach(() => { sent.length = 0; });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `pr-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `pr_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team() {
  const [owner, ada, sam, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Presence", slug: `pr-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  const general = await prisma.conversation.findFirstOrThrow({ where: { workspaceId: ws.id, isGeneral: true } });
  return { ws, owner, ada, sam, outsider, general };
}

// Conversations written directly: rows 2 to 4 build the services that create them.
async function conversation(t, kind, members, extra = {}) {
  const ids = [...new Set(members.map((member) => member.id))].sort();
  const created = await prisma.conversation.create({
    data: {
      workspaceId: t.ws.id, kind, createdById: members[0]?.id ?? null, createdByLabel: "Test", memberCount: ids.length,
      ...(kind === "PUBLIC_CHANNEL" || kind === "PRIVATE_CHANNEL" ? { name: `c-${suffix().slice(0, 12)}` } : { dmKey: ids.join(",") }),
      ...extra,
    },
  });
  if (ids.length) await prisma.conversationMember.createMany({ data: ids.map((userId) => ({ conversationId: created.id, workspaceId: t.ws.id, userId })) });
  return created;
}

async function expectCode(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    return true;
  });
}

const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
const stateOf = (list, userId) => list.find((entry) => entry.userId === userId)?.state;

after(async () => {
  setLiveDriverForTests(undefined);
  if (createdUserIds.length) await redis.del(...createdUserIds.map(presenceKey)).catch(() => undefined);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

// ---------------------------------------------------------------------------
// FR-30: presence
// ---------------------------------------------------------------------------

test("a tab's reports are mirrored in Redis for 6 minutes and decide Active or Away", async () => {
  const t = await team();
  const sam = api(t.sam.id);
  assert.equal(stateOf(await sam.presence.list({ workspaceId: t.ws.id }), t.ada.id), "away");

  await api(t.ada.id).presence.set({ state: "active" });
  const stored = JSON.parse(await redis.get(presenceKey(t.ada.id)));
  assert.equal(stored.state, "active");
  assert.equal(stored.visible, true);
  const ttl = await redis.ttl(presenceKey(t.ada.id));
  assert.ok(ttl > 300 && ttl <= 360, `ttl ${ttl}`);
  assert.equal(stateOf(await sam.presence.list({ workspaceId: t.ws.id }), t.ada.id), "active");
  assert.equal(await presenceService.isVisible(t.ada.id), true);

  // Not used for 10 minutes: idle, which others see as Away.
  await api(t.ada.id).presence.set({ state: "idle" });
  assert.equal(stateOf(await sam.presence.list({ workspaceId: t.ws.id }), t.ada.id), "away");
  assert.equal(await presenceService.isVisible(t.ada.id), true);

  await api(t.ada.id).presence.set({ state: "hidden" });
  assert.equal(await presenceService.isVisible(t.ada.id), false);

  // A tab that stops reporting (closed without a beacon) expires to Away.
  await api(t.ada.id).presence.set({ state: "active" });
  await redis.del(presenceKey(t.ada.id));
  assert.equal(stateOf(await sam.presence.list({ workspaceId: t.ws.id }), t.ada.id), "away");
});

test("with the local driver a change in what others see is announced to every shared workspace, and only a change", async () => {
  const t = await team();
  const other = await api(t.owner.id).workspace.create({ name: "Second", slug: `pr2-${suffix().slice(0, 20)}` });
  await api(t.owner.id).workspace.addMember({ workspaceId: other.id, userId: t.ada.id, role: "MEMBER" });
  sent.length = 0;

  await api(t.ada.id).presence.set({ state: "active" });
  const channels = published().filter((notice) => notice.k === "presence.changed").map((notice) => notice.channel).sort();
  assert.deepEqual(channels, [`user:${t.ada.id}`, `ws:${other.id}`, `ws:${t.ws.id}`].sort());
  assert.ok(published().every((notice) => notice.by === t.ada.id));

  // Still active: nothing to tell.
  sent.length = 0;
  await api(t.ada.id).presence.set({ state: "active" });
  assert.equal(published().length, 0);
  // Idle, then hidden: Away to others both times.
  await api(t.ada.id).presence.set({ state: "idle" });
  sent.length = 0;
  await api(t.ada.id).presence.set({ state: "hidden" });
  assert.equal(published().length, 0);
});

test("only members read a workspace's presence and statuses", async () => {
  const t = await team();
  await expectCode(api(t.outsider.id).presence.list({ workspaceId: t.ws.id }), "NOT_FOUND");
  await expectCode(api(t.outsider.id).presence.statuses({ workspaceId: t.ws.id }), "NOT_FOUND");
  const list = await api(t.ada.id).presence.list({ workspaceId: t.ws.id });
  assert.deepEqual(list.map((entry) => entry.userId).sort(), [t.owner.id, t.ada.id, t.sam.id].sort());
});

// ---------------------------------------------------------------------------
// FR-31: do not disturb, and "Set yourself as away"
// ---------------------------------------------------------------------------

test("do not disturb shows over an active tab, ends by itself at its time and can end early", async () => {
  const t = await team();
  const ada = api(t.ada.id);
  const sam = api(t.sam.id);
  await ada.presence.set({ state: "active" });
  sent.length = 0;

  await expectCode(ada.presence.setDnd({ until: new Date(Date.now() - 60_000) }), "BAD_REQUEST");
  await assert.rejects(ada.presence.setDnd({ until: new Date(Date.now() - 60_000) }), { message: DND_IN_PAST });
  await assert.rejects(ada.presence.setDnd({ until: new Date(Date.now() + 31 * 24 * 60 * 60_000) }), { message: DND_TOO_FAR });

  const until = new Date(Date.now() + 60 * 60_000);
  const result = await ada.presence.setDnd({ until });
  assert.equal(result.dndUntil.getTime(), until.getTime());
  assert.equal(stateOf(await sam.presence.list({ workspaceId: t.ws.id }), t.ada.id), "dnd");
  const statuses = await sam.presence.statuses({ workspaceId: t.ws.id });
  assert.equal(statuses.find((entry) => entry.userId === t.ada.id).dndUntil.getTime(), until.getTime());
  // Others and the member's own tabs hear about it.
  const channels = published().filter((notice) => notice.k === "presence.changed").map((notice) => notice.channel);
  assert.ok(channels.includes(`ws:${t.ws.id}`) && channels.includes(`user:${t.ada.id}`));

  // Its time passes: nothing runs, readers compare with now.
  await prisma.userPreference.update({ where: { userId: t.ada.id }, data: { dndUntil: new Date(Date.now() - 1000) } });
  assert.equal(stateOf(await sam.presence.list({ workspaceId: t.ws.id }), t.ada.id), "active");
  assert.equal((await sam.presence.statuses({ workspaceId: t.ws.id })).find((entry) => entry.userId === t.ada.id), undefined);
  assert.equal((await ada.presence.mine()).dndUntil, null);

  // Ended early.
  await ada.presence.setDnd({ until: new Date(Date.now() + 30 * 60_000) });
  await ada.presence.setDnd({ until: null });
  assert.equal(stateOf(await sam.presence.list({ workspaceId: t.ws.id }), t.ada.id), "active");
});

test("someone who set themselves away reads as Away until they turn it off", async () => {
  const t = await team();
  await api(t.ada.id).presence.set({ state: "active" });
  const away = await api(t.ada.id).presence.setAway({ away: true });
  assert.equal(away.setAway, true);
  assert.equal(stateOf(await api(t.sam.id).presence.list({ workspaceId: t.ws.id }), t.ada.id), "away");
  assert.equal((await api(t.sam.id).presence.statuses({ workspaceId: t.ws.id })).find((entry) => entry.userId === t.ada.id).setAway, true);
  await api(t.ada.id).presence.setAway({ away: false });
  assert.equal(stateOf(await api(t.sam.id).presence.list({ workspaceId: t.ws.id }), t.ada.id), "active");
});

// ---------------------------------------------------------------------------
// FR-32: status
// ---------------------------------------------------------------------------

test("a status with its expiry shows to the workspace, disappears at the expiry, and clears", async () => {
  const t = await team();
  const ada = api(t.ada.id);
  const before = Date.now();
  const set = await ada.presence.setStatus({ emoji: "📅", text: "  In a meeting ", clearAfter: "30m", timeZone: "Africa/Lagos" });
  assert.equal(set.statusText, "In a meeting");
  assert.equal(set.statusEmoji, "📅");
  assert.ok(Math.abs(set.statusExpiresAt.getTime() - (before + 30 * 60_000)) < 5_000);
  assert.deepEqual(
    (await api(t.sam.id).presence.statuses({ workspaceId: t.ws.id })).map(({ userId, statusText }) => ({ userId, statusText })),
    [{ userId: t.ada.id, statusText: "In a meeting" }],
  );
  // Outside the workspace nobody reads it.
  await expectCode(api(t.outsider.id).presence.statuses({ workspaceId: t.ws.id }), "NOT_FOUND");

  await prisma.userPreference.update({ where: { userId: t.ada.id }, data: { statusExpiresAt: new Date(Date.now() - 1000) } });
  assert.deepEqual(await api(t.sam.id).presence.statuses({ workspaceId: t.ws.id }), []);
  assert.equal((await ada.presence.mine()).statusText, null);

  await ada.presence.setStatus({ text: "On holiday", clearAfter: "never", timeZone: "UTC" });
  assert.equal((await ada.presence.mine()).statusExpiresAt, null);
  const cleared = await ada.presence.clearStatus();
  assert.equal(cleared.statusText, null);
  assert.deepEqual(await api(t.sam.id).presence.statuses({ workspaceId: t.ws.id }), []);

  // Text and emoji are checked.
  await expectCode(ada.presence.setStatus({ text: "x".repeat(101), clearAfter: "1h", timeZone: "UTC" }), "BAD_REQUEST");
  await expectCode(ada.presence.setStatus({ emoji: "ab", text: "Hi", clearAfter: "1h", timeZone: "UTC" }), "BAD_REQUEST");
});

test("Today and This week end in the member's own time zone", () => {
  const now = new Date("2026-12-31T22:30:00Z");
  assert.equal(statusExpiry("today", now, "Africa/Lagos").toISOString(), endOfToday(now, "Africa/Lagos").toISOString());
  // 23:30 in Lagos: today ends at midnight there, 23:00 UTC.
  assert.equal(statusExpiry("today", now, "Africa/Lagos").toISOString(), "2026-12-31T23:00:00.000Z");
  // A Thursday: the week ends next Monday 00:00 in that zone.
  assert.equal(statusExpiry("week", now, "UTC").toISOString(), "2027-01-04T00:00:00.000Z");
  assert.equal(statusExpiry("4h", now, "UTC").toISOString(), "2027-01-01T02:30:00.000Z");
  assert.equal(statusExpiry("never", now, "UTC"), null);
});

// ---------------------------------------------------------------------------
// FR-33, NFR-10: typing
// ---------------------------------------------------------------------------

test("typing in a public channel goes to the workspace channel at most once per 3 seconds", async () => {
  const t = await team();
  const ada = api(t.ada.id);
  await redis.del(typingKey(t.general.id, t.ada.id));
  assert.deepEqual(await ada.presence.typing({ workspaceId: t.ws.id, conversationId: t.general.id }), { sent: true });
  const notices = published().filter((notice) => notice.k === "typing");
  assert.deepEqual(
    notices.map((notice) => ({ channel: notice.channel, conversation: notice.t, by: notice.by, scope: notice.s })),
    [{ channel: `ws:${t.ws.id}`, conversation: t.general.id, by: t.ada.id, scope: undefined }],
  );
  const ttl = await redis.ttl(typingKey(t.general.id, t.ada.id));
  assert.ok(ttl > 0 && ttl <= 3, `ttl ${ttl}`);

  sent.length = 0;
  assert.deepEqual(await ada.presence.typing({ workspaceId: t.ws.id, conversationId: t.general.id }), { sent: false });
  assert.equal(published().length, 0);
  // Typing is never stored.
  assert.equal(await prisma.message.count({ where: { conversationId: t.general.id } }), 0);
});

test("typing in a private conversation reaches only its participants' own channels", async () => {
  const t = await team();
  const group = await conversation(t, "GROUP", [t.ada, t.sam, t.owner]);
  const secret = await conversation(t, "PRIVATE_CHANNEL", [t.ada, t.sam]);
  for (const conv of [group, secret]) {
    sent.length = 0;
    await api(t.ada.id).presence.typing({ workspaceId: t.ws.id, conversationId: conv.id });
    const notices = published();
    assert.ok(notices.length > 0);
    assert.ok(notices.every((notice) => notice.channel.startsWith("user:") && notice.s === "p" && notice.t === conv.id));
    assert.equal(notices.some((notice) => notice.channel.startsWith("ws:")), false);
  }
  assert.deepEqual(published().map((notice) => notice.channel).sort(), [`user:${t.ada.id}`, `user:${t.sam.id}`].sort());
  // A member outside it learns nothing, not even that it exists.
  await expectCode(api(t.owner.id).presence.typing({ workspaceId: t.ws.id, conversationId: secret.id }), "NOT_FOUND");
  await expectCode(api(t.outsider.id).presence.typing({ workspaceId: t.ws.id, conversationId: t.general.id }), "NOT_FOUND");
});

test("typing needs a participant, and is off in channels over 50 people", async () => {
  const t = await team();
  const open = await conversation(t, "PUBLIC_CHANNEL", [t.ada]);
  await expectCode(api(t.sam.id).presence.typing({ workspaceId: t.ws.id, conversationId: open.id }), "FORBIDDEN");
  // In the wrong workspace it doesn't exist.
  const elsewhere = await api(t.owner.id).workspace.create({ name: "Elsewhere", slug: `pr3-${suffix().slice(0, 20)}` });
  await expectCode(api(t.ada.id).presence.typing({ workspaceId: elsewhere.id, conversationId: open.id }), "NOT_FOUND");

  const large = await conversation(t, "PUBLIC_CHANNEL", [t.ada, t.sam], { memberCount: 51 });
  sent.length = 0;
  assert.deepEqual(await api(t.ada.id).presence.typing({ workspaceId: t.ws.id, conversationId: large.id }), { sent: false });
  assert.equal(published().length, 0);
});

// ---------------------------------------------------------------------------
// @here (FR-23) and push (FR-59) read the mirror
// ---------------------------------------------------------------------------

test("@here's active people: an active tab, not in do not disturb and not set away", async () => {
  const t = await team();
  const lin = await user("Lin Idle");
  await api(t.ada.id).presence.set({ state: "active" });
  await api(t.sam.id).presence.set({ state: "active" });
  await api(t.owner.id).presence.set({ state: "active" });
  await api(lin.id).presence.set({ state: "idle" });
  await api(t.sam.id).presence.setDnd({ until: new Date(Date.now() + 60 * 60_000) });
  await api(t.owner.id).presence.setAway({ away: true });
  const active = await presenceService.activeUserIds([t.ada.id, t.sam.id, t.owner.id, lin.id, t.outsider.id, t.ada.id]);
  assert.deepEqual([...active], [t.ada.id]);
});

// ---------------------------------------------------------------------------
// The pagehide beacon
// ---------------------------------------------------------------------------

test("the beacon refuses other sites and signed-out callers", async () => {
  const request = (headers) => new Request("http://localhost:3000/api/realtime/presence", { method: "POST", headers });
  assert.equal(sameOrigin(request({ origin: "http://localhost:3000", host: "localhost:3000", "sec-fetch-site": "same-origin" })), true);
  assert.equal(sameOrigin(request({ origin: "https://evil.example", host: "localhost:3000" })), false);
  assert.equal(sameOrigin(request({ "sec-fetch-site": "cross-site", host: "localhost:3000" })), false);
  assert.equal(sameOrigin(request({ host: "localhost:3000" })), false);
  assert.equal((await beacon(request({ origin: "https://evil.example", host: "localhost:3000" }))).status, 403);
  assert.equal((await beacon(request({ origin: "http://localhost:3000", host: "localhost:3000" }))).status, 401);
});
