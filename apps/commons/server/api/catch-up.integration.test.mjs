import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Catch me up: windows, What changed, the brief, newSince and mark as caught up (H6 FR-17 to FR-24).
// Row 4 of the intelligence delivery plan, against a real database with the
// deterministic fake model (never Google): the visit window, its 14-day cap
// and the presets; What changed per section for readable items only, without
// the viewer's own changes, whatever the AI state; the brief made from
// eligible changes only, cited, cached and reused; too little; newSince
// counted without a model call; mark as caught up with its personal notice;
// Home cards; membership; and What changed over a busy week within 300 ms.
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
const { prisma } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { withLiveChanges } = jiti("../live/publish.ts");
const { setModelForTests } = jiti("../ai/model.ts");
const { fakeModel, lastFakePrompt, resetFakePrompt } = jiti("../ai/fake-model.ts");
const { clearBusy } = jiti("../ai/quota.ts");
const { catchUpSpan, briefChanges } = jiti("../intelligence/catch-up.service.ts");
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

const DAY = 24 * 60 * 60_000;
const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `cu-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `cu_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function team(name = "Acme Platform") {
  const [owner, ada, sam, outsider] = await Promise.all(["Olu Owner", "Ada Lovelace", "Sam Okoro", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name, slug: `cu-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: sam.id, role: "MEMBER" });
  // Started an hour ago: only its new replies are news.
  const discussion = await prisma.discussion.create({ data: { workspaceId: ws.id, authorId: owner.id, title: "Search", body: "How should search work?", createdAt: new Date(Date.now() - 60 * 60_000) } });
  const general = await prisma.conversation.findFirstOrThrow({ where: { workspaceId: ws.id, isGeneral: true } });
  return { ws, owner, ada, sam, outsider, discussion, general };
}

const memberOf = (t, who) => ({ workspaceId_userId: { workspaceId: t.ws.id, userId: who.id } });
// "Since your last visit" starts here for this member.
const visitFrom = (t, who, at) => prisma.workspaceMember.update({ where: memberOf(t, who), data: { catchUpFrom: at, lastActiveAt: at } });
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

async function proposal(t, who, question = `Use Postgres for search? ${suffix().slice(0, 6)}`) {
  return withLiveChanges(() => api(who.id).decision.create({
    workspaceId: t.ws.id, sourceDiscussionId: t.discussion.id, idempotencyKey: randomUUID(),
    question, outcome: "Use PostgreSQL full-text search", rationale: "One database to run",
  }));
}

// Changes by Sam, Ada's teammate: a proposal, a discussion, replies, a channel message, a page.
async function busyDay(t) {
  await proposal(t, t.sam);
  await prisma.discussion.create({ data: { workspaceId: t.ws.id, authorId: t.sam.id, title: "Pricing", body: "Should we raise prices?" } });
  for (const body of ["One", "Two"]) await prisma.comment.create({ data: { discussionId: t.discussion.id, workspaceId: t.ws.id, authorId: t.sam.id, body } });
  await send(t.sam, t.general, "Launch is on Friday");
  // Positioned as the page service does (lib/pages/order.ts).
  const [position] = positionsBetween(null, null, 1);
  await prisma.page.create({
    data: {
      workspaceId: t.ws.id, position, title: "Runbook", access: "WORKSPACE", plainText: "Steps to release", createdById: t.sam.id, createdByLabel: t.sam.name, ownerId: t.sam.id,
      lastEditedAt: new Date(), lastEditedById: t.sam.id, lastEditedLabel: t.sam.name,
    },
  });
}

const usageRows = (t) => prisma.aiUsage.findMany({ where: { workspaceId: t.ws.id }, orderBy: { id: "asc" } });
const items = (changes) => changes.sections.flatMap((section) => section.items);

async function expectCode(promise, code, pattern) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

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

test("the window starts at the last visit, before any visit at the join date or 7 days ago, is capped at 14 days, or is a preset (FR-17, FR-18)", () => {
  const now = new Date("2027-01-10T12:00:00Z");
  const joined = new Date("2027-01-08T09:00:00Z");
  const visit = catchUpSpan("visit", { catchUpFrom: new Date("2027-01-09T16:40:00Z"), createdAt: joined }, now);
  assert.deepEqual([visit.from.toISOString(), visit.capped, visit.key], ["2027-01-09T16:40:00.000Z", false, "visit:2027-01-09T16:40:00.000Z"]);
  // No visit yet: the join date when it is within the last 7 days, else 7 days ago.
  assert.equal(catchUpSpan("visit", { catchUpFrom: null, createdAt: joined }, now).from.toISOString(), joined.toISOString());
  assert.equal(catchUpSpan("visit", { catchUpFrom: null, createdAt: new Date("2026-06-01T00:00:00Z") }, now).from.getTime(), now.getTime() - 7 * DAY);
  // More than 14 days away: "A lot happened. Here is the last week."
  const capped = catchUpSpan("visit", { catchUpFrom: new Date(now.getTime() - 20 * DAY), createdAt: joined }, now);
  assert.deepEqual([capped.from.getTime(), capped.capped, capped.key], [now.getTime() - 7 * DAY, true, "visit:capped"]);
  // Presets end now; the key names the preset, so a brief is reused as time moves.
  for (const [window, days] of [["day", 1], ["3days", 3], ["week", 7]]) {
    const span = catchUpSpan(window, { catchUpFrom: null, createdAt: joined }, now);
    assert.deepEqual([span.from.getTime(), span.to.getTime(), span.key], [now.getTime() - days * DAY, now.getTime(), window]);
  }
});

test("What changed lists readable changes by section, leaves out the viewer's own, and works with AI off or not configured (FR-19, NFR-3)", async () => {
  const t = await team();
  await visitFrom(t, t.ada, new Date(Date.now() - 1000));
  await busyDay(t);
  await prisma.discussion.create({ data: { workspaceId: t.ws.id, authorId: t.ada.id, title: "Ada's own", body: "Mine" } });
  const direct = await conversation(t, "DIRECT", [t.ada, t.sam]);
  await send(t.sam, direct, "Private hello");
  // A private channel Ada is not in: not readable, so not listed at all.
  const secret = await conversation(t, "PRIVATE_CHANNEL", [t.sam, t.owner]);
  await send(t.sam, secret, "Secret plans");
  // AI is off in this workspace, and the server has no model: What changed still works.
  setModelForTests(null);
  const changes = await api(t.ada.id).catchUp.changes({ workspaceId: t.ws.id, window: "visit" });
  assert.deepEqual([changes.window, changes.capped], ["visit", false]);
  assert.deepEqual(changes.sections.map((section) => section.key), ["decisions", "discussions", "channels", "direct", "pages"]);
  const all = items(changes);
  assert.equal(changes.total, all.length);
  assert.ok(all.some((item) => item.kind === "decision.proposed" && item.actor === "Sam Okoro"));
  assert.ok(all.some((item) => item.kind === "discussion.created" && item.title === "Pricing"));
  assert.ok(all.some((item) => item.kind === "discussion.busy" && item.title === "Search" && item.count === 2));
  assert.ok(!all.some((item) => item.title === "Ada's own"));
  assert.ok(!all.some((item) => item.title === `#${secret.name}`));
  // Direct messages: counted, never sent on free terms; no text travels to the client.
  const dm = all.find((item) => item.section === "direct");
  assert.deepEqual([dm.count, dm.eligible], [1, false]);
  assert.ok(all.every((item) => !("excerpt" in item) && !("refId" in item)));
  assert.ok(all.every((item) => item.href.startsWith(`/workspace/${t.ws.id}/`)));
  // Sam sees none of his own changes.
  const forSam = items(await api(t.sam.id).catchUp.changes({ workspaceId: t.ws.id, window: "day" }));
  assert.ok(!forSam.some((item) => item.title === "Pricing" || item.kind === "decision.proposed"));
  // Outsiders are refused.
  await expectCode(api(t.outsider.id).catchUp.changes({ workspaceId: t.ws.id, window: "visit" }), "NOT_FOUND");
  await expectCode(api(t.outsider.id).catchUp.cachedBrief({ workspaceId: t.ws.id, window: "visit" }), "NOT_FOUND");
  await expectCode(api(t.outsider.id).catchUp.brief({ workspaceId: t.ws.id, window: "visit" }), "NOT_FOUND");
});

test("the brief is made from eligible changes only, cited, cached and reused; newSince counts new changes without a model call (FR-21, FR-22, NFR-13)", async () => {
  const t = await team();
  await aiOn(t);
  await visitFrom(t, t.ada, new Date(Date.now() - 1000));
  await busyDay(t);
  const direct = await conversation(t, "DIRECT", [t.ada, t.sam]);
  await send(t.sam, direct, "Private hello zq_private_marker");
  const input = { workspaceId: t.ws.id, window: "visit" };
  const ada = api(t.ada.id);
  assert.deepEqual(await ada.catchUp.cachedBrief(input), { brief: null, newSince: 0 });
  const eligible = items(await ada.catchUp.changes(input)).filter((item) => item.eligible).length;
  assert.ok(eligible >= 4);

  const made = await withLiveChanges(() => ada.catchUp.brief(input));
  assert.equal(made.status, "ok");
  assert.equal(made.cached, false);
  const prompt = lastFakePrompt();
  // Free terms: the direct message is listed but its text never reaches the model.
  assert.ok(!prompt.user.includes("zq_private_marker"));
  assert.match(prompt.user, /Launch is on Friday/);
  assert.match(prompt.system, /brief of what changed/);
  // Cited: the headline and every bullet name sources by number; links come from Commons.
  assert.ok(made.brief.headline.text && made.brief.headline.cites.length);
  assert.ok(made.brief.sections.length && made.brief.sections.every((section) => section.bullets.every((bullet) => bullet.cites.length)));
  assert.ok(made.brief.sources.length && made.brief.sources.every((source) => source.href.startsWith(`/workspace/${t.ws.id}/`)));
  assert.equal(made.brief.changeCount, eligible);
  assert.ok(published().some((notice) => notice.k === "intelligence.usage"));
  // Ada's other tabs show the new brief: a personal notice, never the workspace.
  const briefed = () => published().filter((notice) => notice.k === "catchup.brief");
  assert.deepEqual(briefed().map((notice) => [notice.channel, notice.w, notice.s]), [[`user:${t.ada.id}`, t.ws.id, "p"]]);
  assert.deepEqual((await usageRows(t)).map((row) => [row.feature, row.outcome, row.userId]), [["CATCH_UP", "OK", t.ada.id]]);

  // Read back for the same window; asking again reuses it without the model.
  const stored = await ada.catchUp.cachedBrief(input);
  assert.equal(stored.newSince, 0);
  assert.deepEqual(stored.brief.sections, made.brief.sections);
  assert.equal(stored.brief.changeCount, eligible);
  resetFakePrompt();
  const again = await withLiveChanges(() => ada.catchUp.brief(input));
  assert.deepEqual([again.status, again.cached, lastFakePrompt()], ["ok", true, null]);
  // A reused brief already shows in the other tabs: no second notice.
  assert.equal(briefed().length, 1);
  assert.equal(again.brief.createdAt, made.brief.createdAt);
  assert.equal(again.brief.changeCount, eligible);
  // The brief is Ada's: Sam has none for his window; another window is another brief.
  assert.equal((await api(t.sam.id).catchUp.cachedBrief(input)).brief, null);
  assert.equal((await ada.catchUp.cachedBrief({ ...input, window: "week" })).brief, null);

  // A teammate posts: "1 new thing since this brief", counted without the model or a usage row.
  await wait(20);
  const before = (await usageRows(t)).length;
  resetFakePrompt();
  await send(t.owner, t.general, "One more thing");
  const fresh = await ada.catchUp.cachedBrief(input);
  assert.equal(fresh.newSince, 1);
  assert.equal(fresh.brief.createdAt, made.brief.createdAt);
  assert.equal(lastFakePrompt(), null);
  assert.equal((await usageRows(t)).length, before);
  // Update brief: the changes differ, so the model is asked again.
  const updated = await ada.catchUp.brief(input);
  assert.deepEqual([updated.status, updated.cached], ["ok", false]);
  assert.notEqual(updated.brief.sourceHash, made.brief.sourceHash);
  assert.equal((await ada.catchUp.cachedBrief(input)).newSince, 0);
  // Moving the window (caught up) leaves the old brief behind.
  await ada.catchUp.markCaughtUp({ workspaceId: t.ws.id });
  assert.deepEqual(await ada.catchUp.cachedBrief(input), { brief: null, newSince: 0 });
});

test("fewer than 3 eligible changes make no brief and no model call; a request that is not ready is refused (FR-1, FR-21)", async () => {
  const t = await team();
  await visitFrom(t, t.ada, new Date(Date.now() - 1000));
  await send(t.sam, t.general, "Just one message");
  const direct = await conversation(t, "DIRECT", [t.ada, t.sam]);
  await send(t.sam, direct, "And a direct one");
  const input = { workspaceId: t.ws.id, window: "visit" };
  // AI is off: the brief is refused with its state, logged, and never reaches the model.
  await expectCode(api(t.ada.id).catchUp.brief(input), "PRECONDITION_FAILED", /AI is off in Acme Platform/);
  assert.equal(lastFakePrompt(), null);
  assert.deepEqual((await usageRows(t)).map((row) => row.outcome), ["UNAVAILABLE"]);
  // On, but only one eligible change (the direct message is not sent on free terms).
  await aiOn(t);
  assert.deepEqual(await api(t.ada.id).catchUp.brief(input), { status: "too_little", changeCount: 1 });
  assert.equal(lastFakePrompt(), null);
  assert.equal((await usageRows(t)).length, 1);
  // A member who hides AI features is refused too.
  await prisma.userPreference.upsert({ where: { userId: t.sam.id }, create: { userId: t.sam.id, aiFeatures: false }, update: { aiFeatures: false } });
  await expectCode(api(t.sam.id).catchUp.brief(input), "PRECONDITION_FAILED");
  // The brief's budget: eligible changes only, at most 60, in collectChanges' order.
  const many = Array.from({ length: 80 }, (_, index) => ({ eligible: index % 2 === 0, title: `Change ${index}`, detail: null, excerpt: "x".repeat(100) }));
  const picked = briefChanges(many);
  assert.equal(picked.length, 40);
  assert.ok(picked.every((change) => change.eligible));
  assert.equal(briefChanges(Array.from({ length: 90 }, () => ({ eligible: true, title: "t", detail: null, excerpt: "" }))).length, 60);
});

test("mark as caught up moves the window to now on every tab and clears the Home card (FR-23, FR-24)", async () => {
  const t = await team();
  const since = new Date(Date.now() - 1000);
  await visitFrom(t, t.ada, since);
  await busyDay(t);
  const ada = api(t.ada.id);
  const card = (await ada.catchUp.homeCards()).find((item) => item.workspaceId === t.ws.id);
  assert.deepEqual([card.workspaceName, card.since], ["Acme Platform", since.toISOString()]);
  assert.equal(card.count, (await ada.catchUp.changes({ workspaceId: t.ws.id, window: "visit" })).total);
  assert.ok(card.count >= 4);

  sent.length = 0;
  const marked = await withLiveChanges(() => ada.catchUp.markCaughtUp({ workspaceId: t.ws.id }));
  const member = await prisma.workspaceMember.findUniqueOrThrow({ where: memberOf(t, t.ada) });
  assert.equal(member.catchUpFrom.toISOString(), marked.catchUpFrom);
  assert.equal(member.lastActiveAt.getTime(), member.catchUpFrom.getTime());
  // Personal: only Ada's own tabs hear about it.
  const notices = published().filter((notice) => notice.k === "catchup.changed");
  assert.deepEqual(notices.map((notice) => [notice.channel, notice.s]), [[`user:${t.ada.id}`, "p"]]);
  const caughtUp = await ada.catchUp.changes({ workspaceId: t.ws.id, window: "visit" });
  assert.deepEqual([caughtUp.total, caughtUp.from], [0, marked.catchUpFrom]);
  assert.ok(!(await ada.catchUp.homeCards()).some((item) => item.workspaceId === t.ws.id));
  // Presets still show the day.
  assert.ok((await ada.catchUp.changes({ workspaceId: t.ws.id, window: "day" })).total >= 4);
  // Sam's window is his own; outsiders are refused and get no card.
  assert.notEqual((await prisma.workspaceMember.findUniqueOrThrow({ where: memberOf(t, t.sam) })).catchUpFrom?.toISOString(), marked.catchUpFrom);
  await expectCode(api(t.outsider.id).catchUp.markCaughtUp({ workspaceId: t.ws.id }), "NOT_FOUND");
  assert.ok(!(await api(t.outsider.id).catchUp.homeCards()).some((item) => item.workspaceId === t.ws.id));
});

test("What changed answers within 300 ms at p95 for a busy week (NFR-4)", async () => {
  const t = await team("Busy week");
  const now = Date.now();
  await visitFrom(t, t.ada, new Date(now - 7 * DAY + 60_000));
  const at = (index, total) => new Date(now - 7 * DAY + 120_000 + Math.floor(((7 * DAY - 240_000) * index) / total));
  // Ten channels with 3,000 messages between them.
  const channels = [];
  for (let index = 0; index < 10; index += 1) channels.push(await conversation(t, "PUBLIC_CHANNEL", [t.ada, t.sam, t.owner]));
  const messages = Array.from({ length: 3000 }, (_, index) => ({
    workspaceId: t.ws.id, conversationId: channels[index % channels.length].id, authorId: index % 3 ? t.sam.id : t.owner.id,
    authorLabel: index % 3 ? "Sam Okoro" : "Olu Owner", body: `Update ${index} on the release plan`, createdAt: at(index, 3000),
  }));
  for (let index = 0; index < messages.length; index += 1000) await prisma.message.createMany({ data: messages.slice(index, index + 1000) });
  await prisma.conversation.updateMany({ where: { id: { in: channels.map((channel) => channel.id) } }, data: { lastMessageAt: new Date(now - 60_000) } });
  // Sixty discussions with 600 replies.
  await prisma.discussion.createMany({ data: Array.from({ length: 60 }, (_, index) => ({ workspaceId: t.ws.id, authorId: t.sam.id, title: `Topic ${index}`, body: `Body ${index}`, createdAt: at(index, 60) })) });
  const discussions = await prisma.discussion.findMany({ where: { workspaceId: t.ws.id }, select: { id: true } });
  await prisma.comment.createMany({ data: Array.from({ length: 600 }, (_, index) => ({ discussionId: discussions[index % discussions.length].id, workspaceId: t.ws.id, authorId: t.owner.id, body: `Reply ${index}`, createdAt: at(index, 600) })) });
  // 300 pages edited by teammates, positioned as the page service does.
  const positions = positionsBetween(null, null, 300);
  await prisma.page.createMany({
    data: positions.map((position, index) => ({
      workspaceId: t.ws.id, position, title: `Page ${index}`, access: "WORKSPACE", plainText: `Notes ${index}`, createdById: t.sam.id, createdByLabel: "Sam Okoro", ownerId: t.sam.id,
      lastEditedAt: at(index, 300), lastEditedById: t.sam.id, lastEditedLabel: "Sam Okoro",
    })),
  });
  // And twenty proposals.
  for (let index = 0; index < 20; index += 1) await proposal(t, index % 2 ? t.sam : t.owner);

  const ada = api(t.ada.id);
  const warm = await ada.catchUp.changes({ workspaceId: t.ws.id, window: "visit" });
  assert.ok(warm.total > 200);
  assert.equal(items(warm).length, 200);
  const timings = [];
  for (let run = 0; run < 20; run += 1) {
    const started = performance.now();
    await ada.catchUp.changes({ workspaceId: t.ws.id, window: "visit" });
    timings.push(performance.now() - started);
  }
  timings.sort((a, b) => a - b);
  const p95 = timings[Math.ceil(timings.length * 0.95) - 1];
  assert.ok(p95 < 300, `What changed p95 was ${p95.toFixed(1)} ms`);
});
