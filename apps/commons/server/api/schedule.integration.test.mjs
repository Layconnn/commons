import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Send later and reminders, row 7 (H3 TDD, test plan; FRD FR-41 to FR-47,
// NFR-6, NFR-11) against a real database: limits and time bounds, own-only
// access, the due runner sending once when called twice and concurrently
// (QStash plus the sweep), stale QStash calls after an edit, failures with
// each reason, reminders firing once per time, snooze firing again, Done
// clearing "Needs you", arming, live notices on the owner's channel only,
// and QStash signatures accepted and refused (signed with a test key).
const databaseUrl = process.env.DECISION_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_decision_test")) {
  throw new Error("Set DECISION_TEST_DATABASE_URL to an isolated database ending in _decision_test.");
}
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = databaseUrl;
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
process.env.JWT_REFRESH_SECRET ??= "test-jwt-refresh-secret-123456789";
// Test-only values: the due route checks signatures against these keys and
// URL, and the sweep route checks this run secret.
const APP_URL = "http://localhost:3999";
const CURRENT_KEY = "test-current-signing-key";
const NEXT_KEY = "test-next-signing-key";
const RUN_SECRET = "test-run-secret-0123456789abcdef0123456789";
process.env.NEXT_PUBLIC_APP_URL = APP_URL;
process.env.QSTASH_CURRENT_SIGNING_KEY = CURRENT_KEY;
process.env.QSTASH_NEXT_SIGNING_KEY = NEXT_KEY;
process.env.DIGEST_RUN_SECRET = RUN_SECRET;
delete process.env.QSTASH_TOKEN;

const jiti = createJiti(import.meta.url, { nativeModules: ["@prisma/client"] });
const { appRouter } = jiti("./root.ts");
const { prisma } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { setQStashPublisherForTests } = jiti("../realtime/qstash.ts");
const { runDue, runDueItem } = jiti("../services/realtime-due.service.ts");
const { scheduleService } = jiti("../services/schedule.service.ts");
const { reminderService } = jiti("../services/reminder.service.ts");
const dueRoute = jiti("../../app/api/realtime/due/route.ts");
const sweepRoute = jiti("../../app/api/realtime/sweep/route.ts");
setRateLimitStore({ limit: async () => ({ success: true }) });
// Notification events are recorded, not queued: SCHEDULED_SEND_FAILED and
// REMINDER_DUE are asserted from them.
const { notificationQueue } = jiti("../queue/notification.queue.ts");
const queued = [];
notificationQueue.add = async (_name, payload, options) => { queued.push(payload); return { id: options?.jobId }; };

const sent = [];
setLiveDriverForTests({ name: "local", publish: async (batches) => { sent.push(...batches); }, revokeUser: async () => undefined });
beforeEach(() => { sent.length = 0; queued.length = 0; setQStashPublisherForTests(null); });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const HOUR = 3_600_000;

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `sch-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `sch_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team() {
  const [owner, ada, sam, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Scheduling", slug: `sch-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  const general = await prisma.conversation.findFirstOrThrow({ where: { workspaceId: ws.id, isGeneral: true } });
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: owner.id, title: "Launch plan", body: "What ships first?" } });
  return { ws, owner, ada, sam, outsider, general, discussion };
}

// Conversations written directly: rows 2 to 4 build the services that create them.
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

// A scheduled message already due, written directly (the API refuses past times).
const due = (t, author, destination, body = "Standup in 5") => prisma.scheduledMessage.create({
  data: { workspaceId: t.ws.id, authorId: author.id, body, sendAt: new Date(Date.now() - 60_000), timeZone: "UTC", ...destination },
});

async function expectCode(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    return true;
  });
}

const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
const directEvents = (type) => queued.filter((event) => event.kind === "direct" && event.type === type);

// A QStash-style signature: an HS256 JWT over the URL and the body's hash.
function sign(body, key = CURRENT_KEY, url = `${APP_URL}/api/realtime/due`) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const header = encode({ alg: "HS256", typ: "JWT" });
  const payload = encode({ iss: "Upstash", sub: url, iat: now, nbf: now - 5, exp: now + 300, jti: randomUUID(), body: createHash("sha256").update(body).digest("base64url") });
  const signature = createHmac("sha256", key).update(`${header}.${payload}`).digest("base64url");
  return `${header}.${payload}.${signature}`;
}

const dueRequest = (body, signature) => new Request(`${APP_URL}/api/realtime/due`, {
  method: "POST", body, headers: { "content-type": "application/json", ...(signature ? { "upstash-signature": signature } : {}) },
});

after(async () => {
  setLiveDriverForTests(undefined);
  setQStashPublisherForTests(undefined);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

// ---------------------------------------------------------------------------
// FR-41, FR-42: scheduling and managing
// ---------------------------------------------------------------------------

test("send later: time bounds, the destination's access, own-only management and the pending limit (FR-41, FR-42)", async () => {
  const t = await team();
  const closed = await conversation(t, "PRIVATE_CHANNEL", [t.ada]);
  const ada = api(t.ada.id);
  const base = { workspaceId: t.ws.id, body: "Release notes are up", timeZone: "Africa/Lagos" };

  // 2 minutes to a year ahead.
  await expectCode(ada.schedule.create({ ...base, conversationId: t.general.id, sendAt: new Date(Date.now() + 30_000) }), "BAD_REQUEST");
  await expectCode(ada.schedule.create({ ...base, conversationId: t.general.id, sendAt: new Date(Date.now() + 400 * 24 * HOUR) }), "BAD_REQUEST");
  // One destination, and a body.
  await expectCode(ada.schedule.create({ ...base, sendAt: new Date(Date.now() + HOUR) }), "BAD_REQUEST");
  await expectCode(ada.schedule.create({ ...base, body: "  ", conversationId: t.general.id, sendAt: new Date(Date.now() + HOUR) }), "BAD_REQUEST");
  // Only where the author can post now: a private channel they are not in does not exist for them.
  await expectCode(api(t.sam.id).schedule.create({ ...base, conversationId: closed.id, sendAt: new Date(Date.now() + HOUR) }), "NOT_FOUND");
  await expectCode(api(t.outsider.id).schedule.create({ ...base, discussionId: t.discussion.id, sendAt: new Date(Date.now() + HOUR) }), "FORBIDDEN");

  const sendAt = new Date(Date.now() + 2 * HOUR);
  const toChannel = await ada.schedule.create({ ...base, conversationId: closed.id, sendAt });
  assert.equal(toChannel.status, "PENDING");
  assert.equal(toChannel.destination.kind, "conversation");
  assert.equal(toChannel.destination.label, `#${closed.name}`);
  assert.equal(toChannel.workspaceName, "Scheduling");
  const reply = await prisma.comment.create({ data: { discussionId: t.discussion.id, workspaceId: t.ws.id, authorId: t.owner.id, body: "Mobile first" } });
  const toReply = await ada.schedule.create({ ...base, discussionId: t.discussion.id, parentCommentId: reply.id, sendAt: new Date(Date.now() + HOUR) });
  assert.equal(toReply.destination.label, "Reply in Launch plan");

  // Listed by time, counted, and changed only by the author.
  assert.deepEqual((await ada.schedule.list({ status: "ALL" })).map((item) => item.id), [toReply.id, toChannel.id]);
  assert.deepEqual(await ada.schedule.count(), { pending: 2, failed: 0 });
  assert.deepEqual(await api(t.sam.id).schedule.list({ status: "ALL" }), []);
  await expectCode(api(t.sam.id).schedule.edit({ scheduledId: toChannel.id, body: "Mine now" }), "NOT_FOUND");
  await expectCode(api(t.sam.id).schedule.cancel({ scheduledId: toChannel.id }), "NOT_FOUND");
  await expectCode(api(t.sam.id).schedule.sendNow({ scheduledId: toChannel.id }), "NOT_FOUND");

  const later = new Date(Date.now() + 5 * HOUR);
  const edited = await ada.schedule.edit({ scheduledId: toChannel.id, body: "Release notes are live", sendAt: later, timeZone: "UTC" });
  assert.equal(edited.body, "Release notes are live");
  assert.equal(new Date(edited.sendAt).getTime(), later.getTime());
  await expectCode(ada.schedule.edit({ scheduledId: toChannel.id, sendAt: new Date(Date.now() + 10_000) }), "BAD_REQUEST");

  await ada.schedule.cancel({ scheduledId: toReply.id });
  await expectCode(ada.schedule.edit({ scheduledId: toReply.id, body: "Too late" }), "CONFLICT");
  assert.deepEqual(await ada.schedule.count(), { pending: 1, failed: 0 });

  // Every change tells the author's own tabs, and nobody else.
  const notices = published().filter((notice) => notice.k === "schedule.changed");
  assert.ok(notices.length >= 3);
  assert.ok(notices.every((notice) => notice.channel === `user:${t.ada.id}`), "schedule notices stay on the author's channel");

  // At most 100 pending.
  await prisma.scheduledMessage.createMany({ data: Array.from({ length: 99 }, (_, index) => ({ workspaceId: t.ws.id, authorId: t.ada.id, conversationId: t.general.id, body: `Bulk ${index}`, sendAt: later, timeZone: "UTC" })) });
  await expectCode(ada.schedule.create({ ...base, conversationId: t.general.id, sendAt: later }), "BAD_REQUEST");
});

// ---------------------------------------------------------------------------
// FR-43, NFR-6: sent once and on time
// ---------------------------------------------------------------------------

test("a due reply is posted exactly once when QStash and the sweep run it at the same time, as its author (FR-43, NFR-6)", async () => {
  const t = await team();
  const item = await due(t, t.ada, { discussionId: t.discussion.id }, "Posting this on schedule");
  const now = new Date();
  const results = await Promise.all([runDueItem("message", item.id, now), runDueItem("message", item.id, now), runDue(now, Date.now() + 30_000)]);
  const outcomes = results.slice(0, 2).map((result) => result.outcome);
  assert.ok(outcomes.includes("skipped"), "a concurrent call finds the item claimed");
  const comments = await prisma.comment.findMany({ where: { discussionId: t.discussion.id, body: "Posting this on schedule" } });
  assert.equal(comments.length, 1, "one reply, however many runners");
  assert.equal(comments[0].authorId, t.ada.id);
  const row = await prisma.scheduledMessage.findUniqueOrThrow({ where: { id: item.id } });
  assert.equal(row.status, "SENT");
  assert.equal(row.sentCommentId, comments[0].id);
  // It triggers the usual reply notifications, and another run does nothing.
  assert.ok(queued.some((event) => event.kind === "comment_created" && event.commentId === comments[0].id));
  assert.equal((await runDueItem("message", item.id)).outcome, "skipped");
  assert.equal(await prisma.comment.count({ where: { discussionId: t.discussion.id, body: "Posting this on schedule" } }), 1);
  assert.ok(published().some((notice) => notice.k === "schedule.changed" && notice.channel === `user:${t.ada.id}`));
});

test("a due conversation message is posted once through the message service, or waits for it (FR-43)", async () => {
  const t = await team();
  const item = await due(t, t.sam, { conversationId: t.general.id }, "Morning all");
  const calls = await Promise.allSettled([runDueItem("message", item.id), runDueItem("message", item.id)]);
  const failure = calls.find((call) => call.status === "rejected");
  if (failure && failure.reason?.code === "SERVICE_UNAVAILABLE") {
    // Before row 3's message service exists, the claim rolls back and the
    // item waits for the next sweep; nothing is lost.
    assert.equal((await prisma.scheduledMessage.findUniqueOrThrow({ where: { id: item.id } })).status, "PENDING");
    return;
  }
  assert.equal(failure, undefined, String(failure?.reason));
  const messages = await prisma.message.findMany({ where: { conversationId: t.general.id, body: "Morning all" } });
  assert.equal(messages.length, 1);
  assert.equal(messages[0].authorId, t.sam.id);
  assert.equal(messages[0].scheduledMessageId, item.id);
  const row = await prisma.scheduledMessage.findUniqueOrThrow({ where: { id: item.id } });
  assert.equal(row.status, "SENT");
  assert.equal(row.sentMessageId, messages[0].id);
});

test("a stale QStash call after an edit to a later time does nothing; Send now posts at once, once (FR-42, FR-43)", async () => {
  const t = await team();
  const created = await api(t.ada.id).schedule.create({ workspaceId: t.ws.id, discussionId: t.discussion.id, body: "Moved later", sendAt: new Date(Date.now() + 3 * 60_000), timeZone: "UTC" });
  await api(t.ada.id).schedule.edit({ scheduledId: created.id, sendAt: new Date(Date.now() + 2 * HOUR) });
  // QStash delivers the old call at the old time.
  assert.equal((await runDueItem("message", created.id, new Date(Date.now() + 3 * 60_000))).outcome, "skipped");
  assert.equal((await prisma.scheduledMessage.findUniqueOrThrow({ where: { id: created.id } })).status, "PENDING");

  const results = await Promise.allSettled([api(t.ada.id).schedule.sendNow({ scheduledId: created.id }), api(t.ada.id).schedule.sendNow({ scheduledId: created.id })]);
  const fulfilled = results.filter((result) => result.status === "fulfilled");
  assert.equal(fulfilled.length, 1);
  assert.equal(fulfilled[0].value.status, "SENT");
  assert.equal(results.find((result) => result.status === "rejected").reason.code, "CONFLICT");
  assert.equal(await prisma.comment.count({ where: { discussionId: t.discussion.id, body: "Moved later" } }), 1);
  await expectCode(api(t.ada.id).schedule.cancel({ scheduledId: created.id }), "CONFLICT");
});

// ---------------------------------------------------------------------------
// FR-44: failures
// ---------------------------------------------------------------------------

test("a due message the author can no longer post is not posted, fails with the reason and tells the author (FR-44)", async () => {
  const t = await team();
  const left = await conversation(t, "PUBLIC_CHANNEL", [t.ada, t.sam]);
  const archived = await conversation(t, "PUBLIC_CHANNEL", [t.ada]);
  const doomed = await prisma.discussion.create({ data: { workspaceId: t.ws.id, authorId: t.owner.id, title: "Doomed", body: "Soon gone" } });
  const items = {
    LEFT: await due(t, t.ada, { conversationId: left.id }, "After I left"),
    ARCHIVED: await due(t, t.ada, { conversationId: archived.id }, "Into the archive"),
    DELETED: await due(t, t.ada, { discussionId: doomed.id }, "Into the void"),
  };
  await prisma.conversationMember.delete({ where: { conversationId_userId: { conversationId: left.id, userId: t.ada.id } } });
  await prisma.conversation.update({ where: { id: archived.id }, data: { archivedAt: new Date() } });
  await prisma.discussion.delete({ where: { id: doomed.id } });

  const run = await runDue(new Date(), Date.now() + 30_000);
  assert.equal(run.done, true);
  assert.ok(run.failed >= 3);
  for (const [reason, item] of Object.entries(items)) {
    const row = await prisma.scheduledMessage.findUniqueOrThrow({ where: { id: item.id } });
    assert.equal(row.status, "FAILED", reason);
    assert.equal(row.failureReason, reason);
    assert.equal(row.body, item.body, "the text is kept to copy");
  }
  assert.equal(await prisma.message.count({ where: { body: { in: ["After I left", "Into the archive"] } } }), 0);
  assert.equal(await prisma.comment.count({ where: { body: "Into the void" } }), 0);
  const failures = directEvents("SCHEDULED_SEND_FAILED").filter((event) => Object.values(items).some((item) => event.metadata.scheduledId === item.id));
  assert.equal(failures.length, 3);
  assert.ok(failures.every((event) => event.recipientUserIds.length === 1 && event.recipientUserIds[0] === t.ada.id));
  assert.ok(failures.some((event) => event.message === `Not sent: you're no longer in #${left.name}.`));
  assert.ok(failures.some((event) => event.message === "Not sent: the channel was archived."));
  assert.ok(failures.some((event) => event.message === "Not sent: the discussion was deleted."));

  // Failed ones stay listed until dismissed.
  assert.equal((await api(t.ada.id).schedule.list({ status: "FAILED" })).length, 3);
  assert.deepEqual(await api(t.ada.id).schedule.count(), { pending: 0, failed: 3 });
  await api(t.ada.id).schedule.cancel({ scheduledId: items.LEFT.id });
  assert.equal((await api(t.ada.id).schedule.list({ status: "ALL" })).length, 2);
});

// ---------------------------------------------------------------------------
// FR-45 to FR-47: reminders
// ---------------------------------------------------------------------------

test("remind me: about a visible item or free-standing with a note, 1 minute to a year, own only (FR-45, FR-47)", async () => {
  const t = await team();
  const closed = await conversation(t, "PRIVATE_CHANNEL", [t.ada]);
  const secret = await prisma.message.create({ data: { workspaceId: t.ws.id, conversationId: closed.id, authorId: t.ada.id, authorLabel: "Ada", body: "Private plans" } });
  const decision = await prisma.decision.create({
    data: {
      workspaceId: t.ws.id, sourceWorkspaceId: t.ws.id, sourceDiscussionId: t.discussion.id, sourceDiscussionTitle: t.discussion.title,
      createdById: t.ada.id, createdByLabel: "Ada", question: "Use PostgreSQL?", idempotencyKey: `sch-${suffix()}`,
    },
  });
  const ada = api(t.ada.id);
  const at = new Date(Date.now() + HOUR);

  await expectCode(ada.reminder.create({ workspaceId: t.ws.id, remindAt: at }), "BAD_REQUEST");
  await expectCode(ada.reminder.create({ workspaceId: t.ws.id, remindAt: new Date(Date.now() + 10_000), note: "Too soon" }), "BAD_REQUEST");
  await expectCode(ada.reminder.create({ workspaceId: t.ws.id, remindAt: at, messageId: secret.id, decisionId: decision.id }), "BAD_REQUEST");
  // Someone who cannot see the private message cannot be reminded about it.
  await expectCode(api(t.sam.id).reminder.create({ workspaceId: t.ws.id, remindAt: at, messageId: secret.id }), "NOT_FOUND");
  await expectCode(api(t.outsider.id).reminder.create({ workspaceId: t.ws.id, remindAt: at, note: "Sneaky" }), "FORBIDDEN");

  const aboutMessage = await ada.reminder.create({ workspaceId: t.ws.id, remindAt: at, messageId: secret.id });
  assert.deepEqual(aboutMessage.target, { kind: "message", id: secret.id, conversationId: closed.id });
  assert.equal(aboutMessage.preview, "Private plans");
  assert.equal(aboutMessage.accessible, true);
  const aboutDecision = await ada.reminder.create({ workspaceId: t.ws.id, remindAt: new Date(Date.now() + 2 * HOUR), decisionId: decision.id, note: "Check the rollout" });
  const free = await ada.reminder.create({ workspaceId: t.ws.id, remindAt: new Date(Date.now() + 3 * HOUR), note: "Renew the domain" });
  assert.equal(free.target, null);

  assert.deepEqual((await ada.reminder.list({ state: "ALL" })).map((item) => item.id), [aboutMessage.id, aboutDecision.id, free.id]);
  assert.deepEqual(await api(t.sam.id).reminder.list({ state: "ALL" }), []);
  await expectCode(api(t.sam.id).reminder.done({ reminderId: free.id }), "NOT_FOUND");
  await expectCode(api(t.sam.id).reminder.delete({ reminderId: free.id }), "NOT_FOUND");

  const edited = await ada.reminder.edit({ reminderId: aboutDecision.id, note: null });
  assert.equal(edited.note, null);
  assert.equal(edited.preview, "Use PostgreSQL?");
  await expectCode(ada.reminder.edit({ reminderId: free.id, note: null }), "BAD_REQUEST");
  await ada.reminder.delete({ reminderId: free.id });
  assert.equal((await ada.reminder.list({ state: "UPCOMING" })).length, 2);
  assert.ok(published().filter((notice) => notice.k === "reminder.changed").every((notice) => notice.channel === `user:${t.ada.id}`));

  // Losing access hides the text but keeps the reminder.
  await prisma.conversationMember.delete({ where: { conversationId_userId: { conversationId: closed.id, userId: t.ada.id } } });
  const hidden = (await ada.reminder.list({ state: "ALL" })).find((item) => item.id === aboutMessage.id);
  assert.equal(hidden.accessible, false);
  assert.equal(hidden.preview, null);
  assert.equal(hidden.target.conversationId, null);
});

test("a due reminder fires once (concurrently), shows in Needs you until Done, and snoozing fires it again (FR-46)", async () => {
  const t = await team();
  const reply = await prisma.comment.create({ data: { discussionId: t.discussion.id, workspaceId: t.ws.id, authorId: t.owner.id, body: "Can someone own the release notes?" } });
  const reminder = await prisma.reminder.create({ data: { workspaceId: t.ws.id, userId: t.ada.id, remindAt: new Date(Date.now() - 1_000), commentId: reply.id } });
  const now = new Date();
  const outcomes = (await Promise.all([runDueItem("reminder", reminder.id, now), runDueItem("reminder", reminder.id, now), runDue(now, Date.now() + 30_000)])).slice(0, 2).map((result) => result.outcome);
  assert.ok(outcomes.includes("skipped"));
  const fired = directEvents("REMINDER_DUE").filter((event) => event.metadata.reminderId === reminder.id);
  assert.equal(fired.length, 1, "exactly one notification");
  assert.equal(fired[0].recipientUserIds[0], t.ada.id);
  assert.equal(fired[0].message, "Reminder: Can someone own the release notes?");
  assert.equal(fired[0].discussionId, t.discussion.id);
  assert.equal(fired[0].commentId, reply.id);
  const firstKey = fired[0].dedupeKey;
  assert.equal(firstKey, `reminder:${reminder.id}:${Math.floor(reminder.remindAt.getTime() / 1000)}`);
  assert.ok(published().some((notice) => notice.k === "reminder.changed" && notice.channel === `user:${t.ada.id}`));

  // Needs you shows it, with what it is about, to its owner only.
  let needs = await api(t.ada.id).home.needsYou({});
  const item = needs.items.find((need) => need.reminderId === reminder.id);
  assert.equal(item.kind, "REMINDER");
  assert.equal(item.title, "Can someone own the release notes?");
  assert.equal(item.discussionId, t.discussion.id);
  assert.equal((await api(t.sam.id).home.needsYou({})).items.some((need) => need.reminderId === reminder.id), false);

  // Snooze removes it until the new time; it then fires again with a new key.
  const until = new Date(Date.now() + 20 * 60_000);
  const snoozed = await api(t.ada.id).reminder.snooze({ reminderId: reminder.id, until });
  assert.equal(snoozed.status, "PENDING");
  assert.equal(snoozed.snoozeCount, 1);
  needs = await api(t.ada.id).home.needsYou({});
  assert.equal(needs.items.some((need) => need.reminderId === reminder.id), false);
  assert.equal((await runDueItem("reminder", reminder.id)).outcome, "skipped", "not due yet");
  assert.equal((await runDueItem("reminder", reminder.id, new Date(until.getTime() + 1_000))).outcome, "fired");
  const again = directEvents("REMINDER_DUE").filter((event) => event.metadata.reminderId === reminder.id);
  assert.equal(again.length, 2);
  assert.notEqual(again[1].dedupeKey, firstKey);

  // Done removes it for good.
  await api(t.ada.id).reminder.done({ reminderId: reminder.id });
  needs = await api(t.ada.id).home.needsYou({});
  assert.equal(needs.items.some((need) => need.reminderId === reminder.id), false);
  assert.equal((await prisma.reminder.findUniqueOrThrow({ where: { id: reminder.id } })).status, "DONE");
  await expectCode(api(t.ada.id).reminder.done({ reminderId: reminder.id }), "CONFLICT");
});

test("a reminder about an item the owner can no longer see fires without its text (FR-46, NFR-2)", async () => {
  const t = await team();
  const closed = await conversation(t, "PRIVATE_CHANNEL", [t.ada, t.sam]);
  const secret = await prisma.message.create({ data: { workspaceId: t.ws.id, conversationId: closed.id, authorId: t.sam.id, authorLabel: "Sam", body: "The acquisition closes Friday" } });
  const reminder = await prisma.reminder.create({ data: { workspaceId: t.ws.id, userId: t.ada.id, remindAt: new Date(Date.now() - 1_000), messageId: secret.id } });
  await prisma.conversationMember.delete({ where: { conversationId_userId: { conversationId: closed.id, userId: t.ada.id } } });
  assert.equal((await runDueItem("reminder", reminder.id)).outcome, "fired");
  const [event] = directEvents("REMINDER_DUE").filter((entry) => entry.metadata.reminderId === reminder.id);
  assert.equal(event.message, "Reminder: You no longer have access to this item.");
  assert.equal(event.conversationId, null);
  assert.equal(event.messageId, null);
  assert.doesNotMatch(JSON.stringify(event), /acquisition/);
  const need = (await api(t.ada.id).home.needsYou({})).items.find((entry) => entry.reminderId === reminder.id);
  assert.equal(need.title, "You no longer have access to this item.");
  assert.equal(need.conversationId, null);
});

// ---------------------------------------------------------------------------
// Arming and trusted callers (NFR-11)
// ---------------------------------------------------------------------------

test("items are armed in QStash within 7 days; the sweep arms what was refused", async () => {
  const t = await team();
  const calls = [];
  const fake = { publishJSON: async (request) => { calls.push(request); return { messageId: `m${calls.length}` }; } };
  setQStashPublisherForTests(fake);
  const soon = new Date(Date.now() + HOUR);
  const created = await api(t.ada.id).reminder.create({ workspaceId: t.ws.id, remindAt: soon, note: "Armed" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${APP_URL}/api/realtime/due`);
  assert.deepEqual(calls[0].body, { kind: "reminder", id: created.id });
  assert.equal(calls[0].deduplicationId, `reminder:${created.id}:${Math.floor(soon.getTime() / 1000)}`);
  assert.equal((await prisma.reminder.findUniqueOrThrow({ where: { id: created.id } })).armedFor.getTime(), soon.getTime());
  // Beyond 7 days: not armed now.
  const far = await api(t.ada.id).schedule.create({ workspaceId: t.ws.id, discussionId: t.discussion.id, body: "Next month", sendAt: new Date(Date.now() + 30 * 24 * HOUR), timeZone: "UTC" });
  assert.equal(calls.length, 1);
  assert.equal((await prisma.scheduledMessage.findUniqueOrThrow({ where: { id: far.id } })).armedFor, null);

  // Refused while QStash was unavailable; the sweep arms it once it is back.
  setQStashPublisherForTests(null);
  const refused = await api(t.ada.id).schedule.create({ workspaceId: t.ws.id, discussionId: t.discussion.id, body: "Refused at first", sendAt: new Date(Date.now() + 2 * HOUR), timeZone: "UTC" });
  assert.equal((await prisma.scheduledMessage.findUniqueOrThrow({ where: { id: refused.id } })).armedFor, null);
  setQStashPublisherForTests(fake);
  const run = await runDue(new Date(), Date.now() + 30_000);
  assert.equal(run.done, true);
  assert.ok(calls.some((call) => call.body.id === refused.id));
  assert.ok(!calls.some((call) => call.body.id === far.id), "beyond the window waits");
  const armedRow = await prisma.scheduledMessage.findUniqueOrThrow({ where: { id: refused.id } });
  assert.equal(armedRow.armedFor.getTime(), armedRow.sendAt.getTime());
  // A second sweep does not arm those again.
  const before = calls.length;
  await runDue(new Date(), Date.now() + 30_000);
  assert.equal(calls.slice(before).filter((call) => call.body.id === refused.id || call.body.id === created.id).length, 0);
});

test("the due route runs only signed QStash calls; the sweep route needs the run secret (NFR-11)", async () => {
  const t = await team();
  const reminder = await prisma.reminder.create({ data: { workspaceId: t.ws.id, userId: t.sam.id, remindAt: new Date(Date.now() - 1_000), note: "Signed call" } });
  const body = JSON.stringify({ kind: "reminder", id: reminder.id });

  assert.equal((await dueRoute.POST(dueRequest(body))).status, 401, "unsigned");
  assert.equal((await dueRoute.POST(dueRequest(body, sign(body, "a-wrong-key")))).status, 401, "wrong key");
  assert.equal((await dueRoute.POST(dueRequest(JSON.stringify({ kind: "reminder", id: "someone-else" }), sign(body)))).status, 401, "body changed after signing");
  assert.equal((await dueRoute.POST(dueRequest(body, sign(body, CURRENT_KEY, "https://elsewhere.example/api/realtime/due")))).status, 401, "another URL");
  assert.equal((await prisma.reminder.findUniqueOrThrow({ where: { id: reminder.id } })).status, "PENDING");

  // The next signing key works too (key rotation).
  const response = await dueRoute.POST(dueRequest(body, sign(body, NEXT_KEY)));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).outcome, "fired");
  assert.equal((await prisma.reminder.findUniqueOrThrow({ where: { id: reminder.id } })).status, "FIRED");
  // QStash retrying the same call changes nothing.
  assert.equal((await (await dueRoute.POST(dueRequest(body, sign(body)))).json()).outcome, "skipped");
  assert.equal(directEvents("REMINDER_DUE").filter((event) => event.metadata.reminderId === reminder.id).length, 1);

  const sweep = (authorization) => sweepRoute.POST(new Request(`${APP_URL}/api/realtime/sweep`, { method: "POST", headers: authorization ? { authorization } : {} }));
  assert.equal((await sweep()).status, 401);
  assert.equal((await sweep("Bearer not-the-secret-not-the-secret-000000")).status, 401);
  const swept = await sweep(`Bearer ${RUN_SECRET}`);
  assert.equal(swept.status, 200);
  assert.equal((await swept.json()).done, true);
});

test("the services check time bounds against the server's clock", async () => {
  const t = await team();
  const now = new Date("2027-03-01T10:00:00Z");
  await expectCode(scheduleService.create(t.ada.id, { workspaceId: t.ws.id, discussionId: t.discussion.id, body: "x", sendAt: new Date("2027-03-01T10:01:00Z"), timeZone: "UTC" }, { requestId: "r" }, now), "BAD_REQUEST");
  await expectCode(reminderService.create(t.ada.id, { workspaceId: t.ws.id, note: "x", remindAt: new Date("2028-03-05T10:00:00Z") }, { requestId: "r" }, now), "BAD_REQUEST");
});
