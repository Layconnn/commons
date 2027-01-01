import assert from "node:assert/strict";
import { createDecipheriv, createECDH, createHmac, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import test, { after, before, beforeEach } from "node:test";

import createJiti from "jiti";

// Web push, row 9 (H3 TDD, test plan; FRD FR-56 to FR-63, NFR-9, NFR-11)
// against a real database: subscribe and the 10-device limit, own-only
// devices, delivery to a local fake push endpoint (the VAPID Authorization
// header and an aes128gcm body this test decrypts), skipping people who are
// visible, in do not disturb or in quiet hours across midnight, collapsing a
// conversation's pushes within 30 seconds, 404 and 410 deleting the
// subscription while other failures leave it, previews off, the badge, the
// notification processor pushing only rows it inserted, the opened route
// marking the notification read, and live notices on the owner's channel only.
const databaseUrl = process.env.DECISION_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_decision_test")) {
  throw new Error("Set DECISION_TEST_DATABASE_URL to an isolated database ending in _decision_test.");
}
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = databaseUrl;
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
process.env.JWT_REFRESH_SECRET ??= "test-jwt-refresh-secret-123456789";
// Test-only VAPID keys, made for this run.
const webpush = createRequire(import.meta.url)("web-push");
const VAPID = webpush.generateVAPIDKeys();
process.env.VAPID_PUBLIC_KEY = VAPID.publicKey;
process.env.VAPID_PRIVATE_KEY = VAPID.privateKey;
process.env.VAPID_SUBJECT = "mailto:push-test@example.test";

const jiti = createJiti(import.meta.url, { nativeModules: ["@prisma/client"] });
const { appRouter } = jiti("./root.ts");
const { prisma } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { env } = jiti("../env.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { signAccessToken } = jiti("../middleware/auth.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { pushService, pushCollapseKey, isHeld, previewText, PUSH_COPY } = jiti("../services/push.service.ts");
const { deliverFanout } = jiti("../queue/notification.processor.ts");
const openedRoute = jiti("../../app/api/push/opened/route.ts");
setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
notificationQueue.add = async (_name, _payload, options) => ({ id: options?.jobId });

const sent = [];
setLiveDriverForTests({ name: "local", publish: async (batches) => { sent.push(...batches); }, revokeUser: async () => undefined });
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));

// ---------------------------------------------------------------------------
// A fake push service: records each request and answers by path.
// ---------------------------------------------------------------------------
const received = [];
const ANSWERS = { "/gone": 410, "/missing": 404, "/broken": 500 };
const server = createServer((request, response) => {
  const chunks = [];
  request.on("data", (chunk) => chunks.push(chunk));
  request.on("end", () => {
    received.push({ path: request.url, headers: request.headers, body: Buffer.concat(chunks) });
    response.statusCode = ANSWERS[request.url] ?? 201;
    response.end();
  });
});
let base = "";
before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
beforeEach(() => { sent.length = 0; received.length = 0; });

// A browser's push keys (P-256 and a 16-byte auth secret), kept to decrypt.
function browserKeys() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { ecdh, p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16) };
}

// RFC 8291 (aes128gcm), decrypted as a browser would.
function decrypt(body, keys) {
  const salt = body.subarray(0, 16);
  const idLength = body[20];
  const serverKey = body.subarray(21, 21 + idLength);
  const ciphertext = body.subarray(21 + idLength);
  const hmac = (key, data) => createHmac("sha256", key).update(data).digest();
  const secret = keys.ecdh.computeSecret(serverKey);
  const ikm = hmac(hmac(keys.auth, secret), Buffer.concat([Buffer.from("WebPush: info\0"), keys.ecdh.getPublicKey(), serverKey, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01", "binary")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01", "binary")).subarray(0, 12);
  const decipher = createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
  const plain = Buffer.concat([decipher.update(ciphertext.subarray(0, ciphertext.length - 16)), decipher.final()]);
  let end = plain.length - 1;
  while (end > 0 && plain[end] === 0) end -= 1;
  assert.equal(plain[end], 2, "the last record ends with the 0x02 delimiter");
  return JSON.parse(plain.subarray(0, end).toString("utf8"));
}

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const MINUTE = 60_000;

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `push-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `push_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team() {
  const [owner, ada, sam] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Push Lab", slug: `push-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  return { ws, owner, ada, sam };
}

// A device on the fake push service, written directly (the API takes https only).
async function device(owner, path = `/${suffix()}`) {
  const keys = browserKeys();
  const row = await prisma.pushSubscription.create({
    data: { userId: owner.id, endpoint: `${base}${path}`, p256dh: keys.p256dh, auth: keys.auth.toString("base64url"), deviceLabel: "Chrome on Windows" },
  });
  return { row, keys, path };
}

// A direct message between two people, written directly (rows 3 and 4 build the services).
async function directMessage(t, from, to, body) {
  const ids = [from.id, to.id].sort();
  const conversation = await prisma.conversation.create({
    data: { workspaceId: t.ws.id, kind: "DIRECT", createdById: from.id, createdByLabel: from.name, memberCount: 2, dmKey: ids.join(",") },
  });
  await prisma.conversationMember.createMany({ data: ids.map((userId) => ({ conversationId: conversation.id, workspaceId: t.ws.id, userId })) });
  const message = await prisma.message.create({ data: { workspaceId: t.ws.id, conversationId: conversation.id, authorId: from.id, authorLabel: from.name, body } });
  return { conversation, message };
}

async function notification(t, recipient, data) {
  return prisma.notification.create({
    data: {
      dedupeKey: `push-test:${suffix()}`, recipientUserId: recipient.id, workspaceId: t.ws.id, actorUserId: t.sam.id,
      type: "DIRECT_MESSAGE", message: "Sam Okoro sent you a message.", ...data,
    },
  });
}

const forPush = (row) => ({
  id: row.id, recipientUserId: row.recipientUserId, workspaceId: row.workspaceId, type: row.type, message: row.message,
  conversationId: row.conversationId, messageId: row.messageId, discussionId: row.discussionId, metadata: row.metadata,
});

async function expectCode(promise, code, message) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (message) assert.equal(error.message, message);
    return true;
  });
}

after(async () => {
  setLiveDriverForTests(undefined);
  server.close();
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

// ---------------------------------------------------------------------------
// FR-58: devices
// ---------------------------------------------------------------------------

test("config gives the public key only, and devices are added up to ten, listed and removed by their owner", async () => {
  const ada = await user("Ada Lovelace");
  const sam = await user("Sam Okoro");
  const config = await api(ada.id).push.config();
  assert.deepEqual(config, { enabled: true, publicKey: VAPID.publicKey });
  assert.ok(!JSON.stringify(config).includes(VAPID.privateKey), "the private key never leaves the server (NFR-11)");

  const keys = browserKeys();
  const input = (n) => ({ endpoint: `https://push.example.test/send/${ada.id}/${n}`, keys: { p256dh: keys.p256dh, auth: keys.auth.toString("base64url") }, deviceLabel: `Chrome ${n}` });
  for (let n = 0; n < 10; n += 1) await api(ada.id).push.subscribe(input(n));
  await expectCode(api(ada.id).push.subscribe(input(10)), "BAD_REQUEST", PUSH_COPY.tooMany);
  // The same browser again updates its row instead of counting twice.
  const again = await api(ada.id).push.subscribe({ ...input(3), deviceLabel: "Edge on Windows" });
  assert.equal(again.deviceLabel, "Edge on Windows");
  const devices = await api(ada.id).push.devices();
  assert.equal(devices.length, 10);
  assert.deepEqual(Object.keys(devices[0]).sort(), ["createdAt", "deviceLabel", "id", "lastSuccessAt"], "endpoints and keys are never sent back");

  // Live: only Ada's own channel hears about her devices.
  assert.ok(published().length > 0);
  assert.ok(published().every((notice) => notice.k === "push.changed" && notice.channel === `user:${ada.id}`));

  // Own only.
  await expectCode(api(sam.id).push.remove({ deviceId: devices[0].id }), "NOT_FOUND");
  await api(ada.id).push.remove({ deviceId: devices[0].id });
  assert.equal((await api(ada.id).push.devices()).length, 9);
  // Sign-out on a device forgets it; repeating it is harmless.
  assert.deepEqual(await api(ada.id).push.unsubscribe({ endpoint: input(5).endpoint }), { removed: true });
  assert.deepEqual(await api(ada.id).push.unsubscribe({ endpoint: input(5).endpoint }), { removed: false });
  assert.deepEqual(await api(sam.id).push.unsubscribe({ endpoint: input(6).endpoint }), { removed: false }, "another member can't remove it");
  assert.equal((await api(ada.id).push.devices()).length, 8);

  // A browser another account signs in on moves to that account.
  await api(sam.id).push.subscribe(input(7));
  assert.equal((await api(ada.id).push.devices()).length, 7);
  assert.equal((await api(sam.id).push.devices()).length, 1);

  await expectCode(api(ada.id).push.subscribe({ ...input(11), endpoint: "http://push.example.test/insecure" }), "BAD_REQUEST");
});

test("previews and quiet hours are saved per member, both times or neither", async () => {
  const ada = await user("Ada Lovelace");
  assert.deepEqual(await api(ada.id).push.settings(), { pushPreviews: true, quietStart: null, quietEnd: null, timeZone: "UTC" });
  const saved = await api(ada.id).push.setSettings({ pushPreviews: false, quietStart: 22 * 60, quietEnd: 7 * 60 });
  assert.deepEqual(saved, { pushPreviews: false, quietStart: 1320, quietEnd: 420, timeZone: "UTC" });
  await expectCode(api(ada.id).push.setSettings({ quietStart: 60 }), "BAD_REQUEST");
  await expectCode(api(ada.id).push.setSettings({ quietStart: null, quietEnd: 60 }), "BAD_REQUEST");
  assert.deepEqual(await api(ada.id).push.setSettings({ quietStart: null, quietEnd: null }), { pushPreviews: false, quietStart: null, quietEnd: null, timeZone: "UTC" });
  assert.ok(published().some((notice) => notice.k === "push.changed" && notice.channel === `user:${ada.id}`));
});

test("quiet hours and do not disturb hold push; previews become one line of 120 characters", () => {
  const night = { dndUntil: null, timeZone: "Africa/Lagos", quietStart: 22 * 60, quietEnd: 7 * 60 };
  // 23:30 and 06:59 in Lagos (UTC+1) are inside; 07:00 is not.
  assert.equal(isHeld(night, new Date("2026-12-30T22:30:00Z")), true);
  assert.equal(isHeld(night, new Date("2026-12-31T05:59:00Z")), true);
  assert.equal(isHeld(night, new Date("2026-12-31T06:00:00Z")), false);
  assert.equal(isHeld({ ...night, quietStart: null, quietEnd: null }, new Date("2026-12-30T22:30:00Z")), false);
  assert.equal(isHeld({ ...night, quietStart: null, quietEnd: null, dndUntil: new Date(Date.now() + MINUTE) }, new Date()), true);
  assert.equal(isHeld(null, new Date()), false);
  assert.equal(previewText("**Ship** it [today](https://example.test)\n\n> soon"), "Ship it today soon");
  const long = previewText("a".repeat(200));
  assert.equal(long.length, 120);
  assert.ok(long.endsWith("…"));
});

// ---------------------------------------------------------------------------
// FR-59 to FR-63: delivery
// ---------------------------------------------------------------------------

test("a direct message is pushed, encrypted with VAPID, to each device, and collapsed for 30 seconds", async () => {
  const t = await team();
  const phone = await device(t.ada);
  const laptop = await device(t.ada);
  const { conversation, message } = await directMessage(t, t.sam, t.ada, "Can you review the **launch** checklist before Friday?");
  await redis.del(pushCollapseKey(t.ada.id, conversation.id));
  const first = await notification(t, t.ada, { conversationId: conversation.id, messageId: message.id });

  await pushService.deliverForNotifications([forPush(first)]);
  assert.equal(received.length, 2, "one push per device");
  const request = received.find((item) => item.path === phone.path);
  assert.match(request.headers.authorization, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/);
  assert.ok(request.headers.authorization.endsWith(`k=${VAPID.publicKey}`));
  assert.equal(request.headers["content-encoding"], "aes128gcm");
  assert.equal(request.headers.ttl, "3600");
  assert.equal(request.headers.urgency, "high");
  assert.equal(request.headers.topic, conversation.id, "the push service replaces older pushes of this conversation");
  const payload = decrypt(request.body, phone.keys);
  assert.deepEqual(payload, {
    title: "Push Lab · Sam Okoro",
    body: "Can you review the launch checklist before Friday?",
    url: `/workspace/${t.ws.id}/c/${conversation.id}?m=${message.id}`,
    tag: conversation.id,
    notificationId: first.id,
    badge: 1,
  });
  assert.deepEqual(decrypt(received.find((item) => item.path === laptop.path).body, laptop.keys), payload);
  const stored = await prisma.pushSubscription.findUniqueOrThrow({ where: { id: phone.row.id } });
  assert.ok(stored.lastSuccessAt, "last used is recorded");

  // A second message within 30 seconds stays in-app only.
  received.length = 0;
  const second = await notification(t, t.ada, { conversationId: conversation.id, messageId: message.id });
  await pushService.deliverForNotifications([forPush(second)]);
  assert.equal(received.length, 0);
  // The badge counts unread direct messages and mentions.
  assert.deepEqual(await api(t.ada.id).push.badge(), { count: 2 });
  await prisma.notification.update({ where: { id: first.id }, data: { readAt: new Date() } });
  assert.deepEqual(await api(t.ada.id).push.badge(), { count: 1 });
});

test("previews off says who wrote, and nobody is pushed while visible, in do not disturb or in quiet hours", async () => {
  const t = await team();
  const phone = await device(t.ada);
  const { conversation, message } = await directMessage(t, t.sam, t.ada, "The numbers for Q4 are in the sheet.");
  const fresh = async () => {
    await redis.del(pushCollapseKey(t.ada.id, conversation.id));
    received.length = 0;
    return forPush(await notification(t, t.ada, { conversationId: conversation.id, messageId: message.id }));
  };

  await api(t.ada.id).push.setSettings({ pushPreviews: false });
  await pushService.deliverForNotifications([await fresh()]);
  assert.equal(received.length, 1);
  assert.equal(decrypt(received[0].body, phone.keys).body, "New message from Sam Okoro");

  // Visible: a tab reported visible (presence:<userId>, written by presence.set).
  await redis.set(`presence:${t.ada.id}`, JSON.stringify({ state: "active", visible: true, at: Date.now() }), "EX", 60);
  await pushService.deliverForNotifications([await fresh()]);
  assert.equal(received.length, 0, "skipped while visible");
  await redis.set(`presence:${t.ada.id}`, JSON.stringify({ state: "hidden", visible: false, at: Date.now() }), "EX", 60);
  await pushService.deliverForNotifications([await fresh()]);
  assert.equal(received.length, 1, "a hidden tab doesn't count");
  await redis.del(`presence:${t.ada.id}`);

  // Do not disturb.
  await prisma.userPreference.update({ where: { userId: t.ada.id }, data: { dndUntil: new Date(Date.now() + 30 * MINUTE) } });
  await pushService.deliverForNotifications([await fresh()]);
  assert.equal(received.length, 0, "held in do not disturb");
  await prisma.userPreference.update({ where: { userId: t.ada.id }, data: { dndUntil: null } });

  // Quiet hours across midnight in Lagos: held at 23:30, sent at noon. Held pushes are not sent later.
  await prisma.userPreference.update({ where: { userId: t.ada.id }, data: { timeZone: "Africa/Lagos", quietStart: 22 * 60, quietEnd: 7 * 60 } });
  await pushService.deliverForNotifications([await fresh()], new Date("2026-12-30T22:30:00Z"));
  assert.equal(received.length, 0, "held in quiet hours");
  await pushService.deliverForNotifications([await fresh()], new Date("2026-12-31T11:00:00Z"));
  assert.equal(received.length, 1);
  // Every in-app notification stayed.
  assert.equal(await prisma.notification.count({ where: { recipientUserId: t.ada.id, conversationId: conversation.id } }), 6);
});

test("a message that belongs to no workspace reaches one person's devices, under the same holds (Public Premises FR-18)", async () => {
  const t = await team();
  const phone = await device(t.ada);
  await device(t.sam);
  const message = { title: "A public fact may have changed", body: "P-0003 PostgreSQL is open source", url: "/premises/curate/f1", tag: "premise-f1" };
  await pushService.sendToUser(t.ada.id, message);
  assert.deepEqual(received.map((item) => item.path), [phone.path]);
  assert.deepEqual(decrypt(received[0].body, phone.keys), { ...message, notificationId: "" });

  received.length = 0;
  await redis.set(`presence:${t.ada.id}`, JSON.stringify({ state: "active", visible: true, at: Date.now() }), "EX", 60);
  await pushService.sendToUser(t.ada.id, message);
  await redis.del(`presence:${t.ada.id}`);
  await api(t.ada.id).push.setSettings({ quietStart: 22 * 60, quietEnd: 7 * 60 });
  await pushService.sendToUser(t.ada.id, message, new Date("2026-12-30T23:30:00Z"));
  // Nobody with no device, and nobody at all.
  await pushService.sendToUser(t.owner.id, message);
  assert.equal(received.length, 0);
});

test("404 and 410 delete the subscription; other failures are logged and leave it; in-app delivery never fails", async () => {
  const t = await team();
  const gone = await device(t.ada, "/gone");
  const missing = await device(t.ada, "/missing");
  const broken = await device(t.ada, "/broken");
  const row = forPush(await notification(t, t.ada, { type: "REMINDER_DUE", message: "Reminder: send the invoice" }));
  await pushService.deliverForNotifications([row]);
  assert.equal(received.length, 3);
  assert.equal(await prisma.pushSubscription.count({ where: { id: { in: [gone.row.id, missing.row.id] } } }), 0);
  assert.ok(await prisma.pushSubscription.findUnique({ where: { id: broken.row.id } }), "a 500 keeps the device");
  // A push service that can't be reached doesn't throw either.
  await prisma.pushSubscription.update({ where: { id: broken.row.id }, data: { endpoint: "http://127.0.0.1:9/unreachable" } });
  await pushService.deliverForNotifications([row]);
  assert.ok(await prisma.pushSubscription.findUnique({ where: { id: broken.row.id } }));
});

test("the processor pushes only the rows it inserted, for push kinds, with the item as the title", async () => {
  const t = await team();
  const phone = await device(t.ada);
  const event = {
    kind: "direct", requestId: suffix(), actorUserId: t.sam.id, workspaceId: t.ws.id, type: "REMINDER_DUE",
    recipientUserIds: [t.ada.id], message: "Reminder: send the invoice", dedupeKey: `reminder:${suffix()}:1`,
    conversationId: null, messageId: null, discussionId: null, commentId: null, metadata: {}, occurredAt: new Date().toISOString(),
  };
  assert.equal(await deliverFanout(event), 1);
  assert.equal(received.length, 1);
  const payload = decrypt(received[0].body, phone.keys);
  assert.equal(payload.title, "Push Lab · Reminder");
  assert.equal(payload.body, "Reminder: send the invoice");
  assert.equal(payload.url, "/scheduled/reminders");
  assert.equal(received[0].headers.urgency, "normal");
  assert.equal(received[0].headers.topic, undefined);
  // A retried job writes nothing and pushes nothing.
  received.length = 0;
  assert.equal(await deliverFanout(event), 0);
  assert.equal(received.length, 0);

  // Kinds outside FR-59 stay in-app.
  const quiet = forPush(await notification(t, t.ada, { type: "DISCUSSION_CREATED", message: "New discussion created in your workspace." }));
  await pushService.deliverForNotifications([quiet]);
  assert.equal(received.length, 0);
});

test("a test push reaches the device whatever do not disturb says, and push is off without VAPID keys", async () => {
  const t = await team();
  const phone = await device(t.ada);
  const later = new Date(Date.now() + 30 * MINUTE);
  await prisma.userPreference.upsert({ where: { userId: t.ada.id }, create: { userId: t.ada.id, dndUntil: later }, update: { dndUntil: later } });
  assert.deepEqual(await api(t.ada.id).push.test({ deviceId: phone.row.id }), { sent: 1, removed: 0 });
  assert.equal(decrypt(received[0].body, phone.keys).body, PUSH_COPY.testBody);
  await expectCode(api(t.sam.id).push.test({ deviceId: phone.row.id }), "NOT_FOUND");
  await expectCode(api(t.sam.id).push.test({}), "NOT_FOUND", PUSH_COPY.noDevices);

  // Without the keys (optional env vars missing), nothing is sent and devices can't be added.
  const saved = env.VAPID_PRIVATE_KEY;
  env.VAPID_PRIVATE_KEY = undefined;
  try {
    assert.deepEqual(await api(t.ada.id).push.config(), { enabled: false, publicKey: null });
    await expectCode(
      api(t.ada.id).push.subscribe({ endpoint: "https://push.example.test/off", keys: { p256dh: phone.keys.p256dh, auth: "AAAAAAAAAAAAAAAAAAAAAA" }, deviceLabel: "Chrome" }),
      "SERVICE_UNAVAILABLE", PUSH_COPY.notSetUp,
    );
    received.length = 0;
    await pushService.deliverForNotifications([forPush(await notification(t, t.ada, { type: "REMINDER_DUE", message: "Reminder" }))]);
    assert.equal(received.length, 0);
    assert.equal((await api(t.ada.id).push.setSettings({ pushPreviews: false })).pushPreviews, false, "settings still save");
  } finally {
    env.VAPID_PRIVATE_KEY = saved;
  }
});

test("opening a push marks its notification read, for its recipient only", async () => {
  const t = await team();
  const row = await notification(t, t.ada, { type: "REMINDER_DUE", message: "Reminder: send the invoice" });
  const call = (headers, body = { notificationId: row.id }) => openedRoute.POST(new Request("https://commons.test/api/push/opened", {
    method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body),
  }));
  const tokenFor = async (userId) => {
    const sessionId = suffix();
    await redis.set(`auth:sid:${sessionId}`, userId, "EX", 300);
    return `Bearer ${signAccessToken(userId, sessionId)}`;
  };

  assert.equal((await call({})).status, 401);
  assert.equal((await call({ authorization: await tokenFor(t.ada.id), origin: "https://evil.test" })).status, 403);
  assert.equal((await call({ authorization: await tokenFor(t.ada.id) }, { notificationId: "nope" })).status, 400);
  assert.equal((await call({ authorization: await tokenFor(t.sam.id) })).status, 404, "someone else's notification");
  assert.equal((await prisma.notification.findUniqueOrThrow({ where: { id: row.id } })).readAt, null);

  sent.length = 0;
  const opened = await call({ authorization: await tokenFor(t.ada.id), origin: "https://commons.test" });
  assert.equal(opened.status, 200);
  assert.ok((await prisma.notification.findUniqueOrThrow({ where: { id: row.id } })).readAt);
  assert.ok(published().some((notice) => notice.k === "notification.read" && notice.channel === `user:${t.ada.id}`), "the Inbox and badge update live");
});
