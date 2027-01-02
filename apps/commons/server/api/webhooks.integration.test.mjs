import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// Webhooks (H7 TDD, test plan; FRD FR-41 to FR-48, NFR-3, NFR-4, NFR-10,
// NFR-13) against a real database and an in-process receiver, with a fixed
// clock and injected DNS: who may manage endpoints, which addresses are
// refused at save and at every attempt, the outbox in the change's own
// transaction, what a payload says and leaves out, signatures, the retry
// schedule, redirects, the log and redelivery, turning a failing endpoint
// off, test events, live notices and the cost when a workspace has none.
const databaseUrl = process.env.DECISION_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_decision_test")) {
  throw new Error("Set DECISION_TEST_DATABASE_URL to an isolated database ending in _decision_test.");
}
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = databaseUrl;
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
process.env.JWT_REFRESH_SECRET ??= "test-jwt-refresh-secret-123456789";
process.env.NEXT_PUBLIC_APP_URL = "https://commons.test";

const jiti = createJiti(import.meta.url, { nativeModules: ["@prisma/client"] });
const { appRouter } = jiti("./root.ts");
const { prisma } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { withLiveChanges } = jiti("../live/publish.ts");
const { bumpCapabilityVersion } = jiti("../enterprise/capabilities.ts");
const { allowTestOrigin, setResolverForTests } = jiti("../enterprise/net.ts");
const { runWithVia } = jiti("../enterprise/actor-context.ts");
const { recordActivity } = jiti("../services/activity.service.ts");
const { planEnterpriseNotice } = jiti("../services/enterprise-notifications/notice.ts");
const { attemptDelivery } = jiti("../webhooks/deliver.ts");
const { setKickSchedulerForTests } = jiti("../webhooks/kick.ts");
const { webhookSweep } = jiti("../webhooks/webhook-sweep.ts");

// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
const jobs = [];
notificationQueue.add = async (name, payload, options) => { jobs.push({ name, payload }); return { id: options?.jobId }; };

// The receiver: keeps what it got and answers what the test says.
const received = [];
let answer = { status: 200 };
const receiver = createServer((request, response) => {
  const chunks = [];
  request.on("data", (chunk) => chunks.push(chunk));
  request.on("end", () => {
    received.push({ method: request.method, path: request.url, headers: request.headers, body: Buffer.concat(chunks).toString("utf8") });
    response.writeHead(answer.status, answer.headers ?? {});
    response.end(answer.body ?? "");
  });
});
await new Promise((resolve) => receiver.listen(0, "127.0.0.1", resolve));
const receiverOrigin = `http://127.0.0.1:${receiver.address().port}`;
allowTestOrigin(receiverOrigin);

// No test asks real DNS.
const PUBLIC = "93.184.216.34";
let names = {};
setResolverForTests(async (host) => {
  if (!names[host]) throw new Error("ENOTFOUND");
  return [].concat(names[host]).map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
});

// After-response attempts wait here until a test runs them.
let kicks = [];
setKickSchedulerForTests((run) => { kicks.push(run); });
const afterResponse = async () => { const runs = kicks; kicks = []; for (const run of runs) await run(); };

const sent = [];
setLiveDriverForTests({
  name: "local",
  publish: async (batches) => { sent.push(...batches); },
  revokeUser: async () => undefined,
  publishDoc: async () => undefined,
});
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));

beforeEach(async () => {
  // The sweep reads the whole database; nothing an earlier test left waiting may be sent in a later one.
  await prisma.webhookDelivery.updateMany({ where: { status: "PENDING" }, data: { status: "FAILED", nextAttemptAt: null } });
  sent.length = 0; received.length = 0; jobs.length = 0; kicks = [];
  answer = { status: 200 };
  names = { "hooks.example.test": PUBLIC };
});

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `wh-${suffix()}`, headers: new Headers({ "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/130" }),
    requestMethod: "POST", ip: "203.0.113.9", responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `wh_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function setup() {
  const [owner, admin, ada, guest, outsider] = await Promise.all(["Olu Owner", "Amy Admin", "Ada Lovelace", "Gus Guest", "Out Sider"].map(user));
  const ws = await api(owner.id).workspace.create({ name: "Acme Platform", slug: `wh-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: admin.id, role: "ADMIN" });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await prisma.workspaceMember.create({ data: { workspaceId: ws.id, userId: guest.id, role: "GUEST" } });
  return { ws, owner, admin, ada, guest, outsider };
}

const add = (who, ws, overrides = {}) => api(who.id).webhook.create({ workspaceId: ws.id, url: `${receiverOrigin}/hook`, events: [], ...overrides });
const discuss = (who, ws, title = "Search") => api(who.id).discussion.create({ workspaceId: ws.id, title, body: "The private-looking body text" });
const deliveriesOf = (endpointId) => prisma.webhookDelivery.findMany({ where: { endpointId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: { event: true } });
const signature = (secret, t, body) => createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const later = (ms) => new Date(Date.now() + ms);
const sweepAt = (now) => webhookSweep(now, Date.now() + 30_000);

after(async () => {
  setLiveDriverForTests(undefined);
  setResolverForTests(null);
  setKickSchedulerForTests(null);
  await new Promise((resolve) => { receiver.close(resolve); receiver.closeAllConnections(); });
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("only people who manage integrations reach endpoints; the secret is shown once and stored sealed (FR-41, FR-44, NFR-3)", async () => {
  const s = await setup();
  const { endpoint, secret } = await add(s.admin, s.ws, { url: "https://hooks.example.test/in?key=s3cr3t-key", description: "Deploy bot", events: ["decision.finalized", "decision.finalized"] });
  assert.match(secret, /^whsec_[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(endpoint.events, ["decision.finalized"]);
  assert.equal(endpoint.createdBy.label, "Amy Admin");

  // A member is refused; a guest and a stranger are refused alike, and cannot tell that the endpoint exists.
  await assert.rejects(add(s.ada, s.ws), { code: "FORBIDDEN" });
  await assert.rejects(api(s.ada.id).webhook.list({ workspaceId: s.ws.id }), { code: "FORBIDDEN" });
  await assert.rejects(api(s.ada.id).webhook.get({ endpointId: endpoint.id }), { code: "FORBIDDEN" });
  for (const who of [s.guest, s.outsider]) {
    await assert.rejects(api(who.id).webhook.list({ workspaceId: s.ws.id }), { code: "FORBIDDEN" });
    for (const call of ["get", "test", "rotateSecret", "remove", "deliveries"]) await assert.rejects(api(who.id).webhook[call]({ endpointId: endpoint.id }), { code: "NOT_FOUND" }, call);
  }
  // A grant to a person is enough.
  await prisma.capabilityGrant.create({ data: { workspaceId: s.ws.id, capability: "MANAGE_INTEGRATIONS", userId: s.ada.id } });
  await bumpCapabilityVersion(s.ws.id);
  assert.equal((await api(s.ada.id).webhook.list({ workspaceId: s.ws.id })).length, 1);

  const edited = await api(s.ada.id).webhook.update({ endpointId: endpoint.id, description: null, events: [] });
  assert.deepEqual([edited.description, edited.events, edited.url], [null, [], "https://hooks.example.test/in?key=s3cr3t-key"]);
  await api(s.admin.id).webhook.rotateSecret({ endpointId: endpoint.id });
  await api(s.admin.id).webhook.setEnabled({ endpointId: endpoint.id, enabled: false });
  const answers = JSON.stringify([await api(s.admin.id).webhook.list({ workspaceId: s.ws.id }), await api(s.admin.id).webhook.get({ endpointId: endpoint.id })]);
  assert.doesNotMatch(answers, /whsec_|v1:|[sS]ealed/);
  const row = await prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: endpoint.id } });
  assert.ok(row.secretSealed.startsWith("v1:") && !JSON.stringify(row).includes(secret));
  await api(s.admin.id).webhook.remove({ endpointId: endpoint.id });
  await assert.rejects(api(s.admin.id).webhook.get({ endpointId: endpoint.id }), { code: "NOT_FOUND" });

  // Every change is in the audit log, with the host but never the address's key or a secret.
  const audit = await prisma.auditEvent.findMany({ where: { workspaceId: s.ws.id, targetId: endpoint.id }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(audit.map((event) => event.action), ["WEBHOOK_CREATED", "WEBHOOK_UPDATED", "WEBHOOK_SECRET_ROTATED", "WEBHOOK_UPDATED", "WEBHOOK_DELETED"]);
  assert.equal(audit[0].targetLabel, "Deploy bot (hooks.example.test)");
  assert.deepEqual([audit[0].actorUserId, audit[0].actorRole, audit[0].ip], [s.admin.id, "ADMIN", "203.0.113.9"]);
  assert.deepEqual(audit[3].details, { enabled: { from: true, to: false } });
  assert.doesNotMatch(JSON.stringify(audit), /whsec_|s3cr3t-key/);
  // Nothing about webhooks is in the member-visible feed.
  assert.equal(await prisma.activityEvent.count({ where: { workspaceId: s.ws.id, subjectId: endpoint.id } }), 0);
});

test("a workspace has at most 10 endpoints, also when they are added at once (FR-41)", async () => {
  const s = await setup();
  const results = await Promise.allSettled(Array.from({ length: 12 }, () => add(s.owner, s.ws)));
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 10);
  assert.ok(results.filter((result) => result.status === "rejected").every((result) => result.reason.code === "CONFLICT"));
});

test("addresses inside a network are refused when saved and again at every attempt (FR-46, NFR-10)", async () => {
  const s = await setup();
  names = { "hooks.example.test": PUBLIC, "inside.test": "10.0.0.8", "mixed.test": [PUBLIC, "169.254.169.254"], "six.test": "fd00::1" };
  const REFUSED = "This address can't receive webhooks.";
  for (const url of [
    "https://127.0.0.1/x", "https://[::1]/x", "https://10.1.2.3/x", "https://169.254.169.254/latest/meta-data", "https://100.64.0.1/x", "https://[::ffff:10.0.0.1]/x",
    "https://localhost/x", "https://metadata.google.internal/x", "https://inside.test/x", "https://mixed.test/x", "https://six.test/x",
  ]) await assert.rejects(add(s.owner, s.ws, { url }), { code: "BAD_REQUEST", message: REFUSED }, url);
  for (const url of ["http://hooks.example.test/x", "ftp://hooks.example.test/x", "https://user:pass@hooks.example.test/x", "https://hooks.example.test:80/x", "https://hooks.example.test:22/x", "https://missing.test/x"]) {
    await assert.rejects(add(s.owner, s.ws, { url }), { code: "BAD_REQUEST" }, url);
  }
  const { endpoint } = await add(s.owner, s.ws, { url: "https://hooks.example.test:8443/x" });
  await assert.rejects(api(s.owner.id).webhook.update({ endpointId: endpoint.id, url: "https://inside.test/x" }), { code: "BAD_REQUEST", message: REFUSED });

  // The name points inside by the time something is sent: no connection is made.
  names = { "hooks.example.test": "127.0.0.1" };
  await discuss(s.owner, s.ws);
  await afterResponse();
  const [delivery] = await deliveriesOf(endpoint.id);
  assert.deepEqual([delivery.status, delivery.attempts, delivery.lastError, delivery.lastStatusCode], ["PENDING", 1, "refused_address", null]);
  assert.equal(received.length, 0);
});

test("an event commits with its change, names it without its content, and is signed (FR-42 to FR-45, NFR-13)", async () => {
  const s = await setup();
  const all = await add(s.owner, s.ws);
  const finals = await add(s.owner, s.ws, { url: `${receiverOrigin}/finals`, events: ["decision.finalized"] });
  const off = await add(s.owner, s.ws, { url: `${receiverOrigin}/off` });
  await api(s.owner.id).webhook.setEnabled({ endpointId: off.endpoint.id, enabled: false });

  const discussion = await discuss(s.ada, s.ws);
  await api(s.ada.id).comment.create({ discussionId: discussion.id, body: "The reply text" });
  const decision = await api(s.owner.id).decision.create({
    workspaceId: s.ws.id, sourceDiscussionId: discussion.id, idempotencyKey: randomUUID(), question: "Which index?", outcome: "GIN over everything", rationale: "It is fast enough",
  });
  await api(s.owner.id).decision.finalize({ workspaceId: s.ws.id, decisionId: decision.id, expectedVersion: decision.version });
  // Nothing is sent inside the request.
  assert.equal(received.length, 0);
  await afterResponse();

  assert.deepEqual((await deliveriesOf(all.endpoint.id)).map((delivery) => delivery.event.type), ["discussion.created", "comment.created", "decision.proposed", "decision.finalized"]);
  assert.deepEqual((await deliveriesOf(finals.endpoint.id)).map((delivery) => [delivery.event.type, delivery.status]), [["decision.finalized", "DELIVERED"]]);
  assert.equal((await deliveriesOf(off.endpoint.id)).length, 0);
  assert.equal(received.length, 5);

  const request = received.find((item) => item.path === "/finals");
  assert.equal(request.method, "POST");
  assert.equal(request.headers["content-type"], "application/json");
  assert.equal(request.headers["user-agent"], "Commons-Webhooks/1");
  assert.equal(request.headers["commons-event"], "decision.finalized");
  const body = JSON.parse(request.body);
  assert.deepEqual(Object.keys(body), ["id", "type", "createdAt", "workspace", "actor", "subject", "data"]);
  assert.match(body.id, /^evt_[A-Za-z0-9_-]{24}$/);
  assert.equal(request.headers["commons-delivery"], body.id);
  assert.deepEqual(body.workspace, { id: s.ws.id, name: "Acme Platform" });
  assert.deepEqual(body.actor, { id: s.owner.id, name: "Olu Owner", role: "OWNER", via: "APP", guest: false });
  assert.deepEqual(body.subject, { type: "decision", id: decision.id, url: `https://commons.test/workspace/${s.ws.id}/decisions/${decision.id}` });
  assert.deepEqual(body.data, { question: "Which index?", status: "DECIDED", authority: "role:OWNER" });
  const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(request.headers["commons-signature"]);
  assert.equal(v1, signature(finals.secret, t, request.body));
  // No text anyone wrote, and nobody's email.
  assert.doesNotMatch(received.map((item) => item.body).join("\n"), /private-looking|reply text|GIN over|fast enough|@example\.test/);

  // A change that rolls back leaves no event.
  const before = await prisma.webhookEvent.count({ where: { workspaceId: s.ws.id } });
  await assert.rejects(prisma.$transaction(async (tx) => {
    await recordActivity(tx, { workspaceId: s.ws.id, actorUserId: s.ada.id, kind: "TEAM_CREATED", subjectType: "TEAM", subjectId: "t1", summary: { name: "Platform", handle: "platform" } });
    assert.equal(await tx.webhookEvent.count({ where: { workspaceId: s.ws.id } }), before + 1);
    throw new Error("undo");
  }), /undo/);
  await afterResponse();
  assert.equal(await prisma.webhookEvent.count({ where: { workspaceId: s.ws.id } }), before);
  assert.equal(received.length, 5);

  // Kinds outside the catalog produce nothing; a guest and "via" are said.
  await recordActivity(prisma, { workspaceId: s.ws.id, actorUserId: s.ada.id, kind: "TEAM_UPDATED", subjectType: "TEAM", subjectId: "t1", summary: { name: "Platform" } });
  await recordActivity(prisma, { workspaceId: s.ws.id, actorUserId: s.ada.id, kind: "PAGE_CREATED", subjectType: "PAGE", subjectId: "p1", summary: { title: "Salaries", private: true } });
  assert.equal(await prisma.webhookEvent.count({ where: { workspaceId: s.ws.id } }), before);
  await runWithVia({ via: "API", viaRef: "token1", viaLabel: "ci-bot" }, () =>
    recordActivity(prisma, { workspaceId: s.ws.id, actorUserId: s.guest.id, kind: "COMMENT_CREATED", subjectType: "COMMENT", subjectId: "c1", summary: { discussionId: discussion.id } }));
  const last = await prisma.webhookEvent.findFirstOrThrow({ where: { workspaceId: s.ws.id }, orderBy: { createdAt: "desc" } });
  assert.deepEqual(last.payload.actor, { id: s.guest.id, name: "Gus Guest", role: "GUEST", via: "API", guest: true });
});

test("private pages and private channels produce no events (FR-43)", async () => {
  const s = await setup();
  const { endpoint } = await add(s.owner, s.ws);
  await api(s.owner.id).page.create({ workspaceId: s.ws.id, title: "Salaries", private: true });
  await api(s.owner.id).channel.create({ workspaceId: s.ws.id, name: `deal-${suffix().slice(0, 6)}`, visibility: "PRIVATE" });
  assert.equal((await deliveriesOf(endpoint.id)).length, 0);
  await api(s.owner.id).page.create({ workspaceId: s.ws.id, title: "Handbook" });
  assert.deepEqual((await deliveriesOf(endpoint.id)).map((delivery) => [delivery.event.type, delivery.event.payload.data]), [["page.created", { title: "Handbook" }]]);
});

test("failures are retried on the schedule, six attempts in all, and each attempt is made once (FR-45)", async () => {
  const s = await setup();
  const { endpoint } = await add(s.owner, s.ws);
  answer = { status: 500, headers: { "x-server": "acme", "set-cookie": "session=abc" }, body: `bad\u0000 ${"é".repeat(600)}` };
  await discuss(s.owner, s.ws);
  await afterResponse();
  let [delivery] = await deliveriesOf(endpoint.id);
  assert.deepEqual([delivery.status, delivery.attempts, delivery.lastStatusCode, delivery.lastError], ["PENDING", 1, 500, "http"]);

  // Not before its time; then once, even when two processes try together.
  let now = new Date(delivery.nextAttemptAt.getTime() - 1);
  assert.equal(await attemptDelivery(delivery.id, { now }), "skipped");
  const waits = [10 * MINUTE, HOUR, 4 * HOUR, 12 * HOUR];
  for (const [index, wait] of waits.entries()) {
    now = delivery.nextAttemptAt;
    const outcomes = await Promise.all([attemptDelivery(delivery.id, { now }), attemptDelivery(delivery.id, { now })]);
    assert.deepEqual(outcomes.sort(), ["retrying", "skipped"]);
    [delivery] = await deliveriesOf(endpoint.id);
    assert.equal(delivery.attempts, index + 2);
    assert.equal(delivery.nextAttemptAt.getTime(), now.getTime() + wait);
  }
  assert.equal(await attemptDelivery(delivery.id, { now: delivery.nextAttemptAt }), "failed");
  [delivery] = await deliveriesOf(endpoint.id);
  assert.deepEqual([delivery.status, delivery.attempts, delivery.nextAttemptAt], ["FAILED", 6, null]);
  assert.equal(received.length, 6);
  // The same event every time: same id, same body.
  assert.equal(new Set(received.map((item) => item.headers["commons-delivery"])).size, 1);
  assert.equal(new Set(received.map((item) => item.body)).size, 1);

  // The log keeps the first 512 characters of the answer, without cookies.
  const view = await api(s.owner.id).webhook.delivery({ deliveryId: delivery.id });
  assert.equal(view.response.status, 500);
  assert.equal(view.response.body, `bad ${"é".repeat(508)}`);
  assert.equal(view.response.headers["x-server"], "acme");
  assert.equal(view.response.headers["set-cookie"], undefined);
  assert.equal(view.request.body, received[0].body);
  assert.equal(view.request.headers["Commons-Signature"], "t=<time>,v1=<signature>");
  assert.equal((await api(s.owner.id).webhook.get({ endpointId: endpoint.id })).status, "failing");
});

test("the sweep makes attempts a crash left behind, and redirects are never followed (FR-45, NFR-13)", async () => {
  const s = await setup();
  const { endpoint } = await add(s.owner, s.ws);
  await discuss(s.owner, s.ws);
  // The process died before its after-response attempt.
  kicks = [];
  await sweepAt(new Date());
  assert.equal((await deliveriesOf(endpoint.id))[0].status, "DELIVERED");
  assert.equal(received.length, 1);

  // It died during an attempt: the claim runs out and the next sweep goes on.
  answer = { status: 302, headers: { location: `${receiverOrigin}/elsewhere` } };
  await discuss(s.owner, s.ws, "Second");
  kicks = [];
  const [, second] = await deliveriesOf(endpoint.id);
  await prisma.webhookDelivery.update({ where: { id: second.id }, data: { attempts: 1, nextAttemptAt: later(MINUTE) } });
  await sweepAt(new Date());
  assert.equal(received.length, 1);
  await sweepAt(later(2 * MINUTE));
  assert.deepEqual(received.map((item) => item.path), ["/hook", "/hook"]);
  const after = await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: second.id } });
  assert.deepEqual([after.status, after.attempts, after.lastStatusCode, after.lastError], ["PENDING", 2, 302, "redirect"]);

  // It died during the last one: closed, not tried a seventh time.
  await prisma.webhookDelivery.update({ where: { id: second.id }, data: { attempts: 6, nextAttemptAt: new Date() } });
  await sweepAt(later(1000));
  assert.deepEqual(await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: second.id }, select: { status: true, lastError: true } }), { status: "FAILED", lastError: "interrupted" });
  assert.equal(received.length, 2);
});

test("after a rotation both secrets sign for 24 hours, then only the new one (FR-44)", async () => {
  const s = await setup();
  const { endpoint, secret: old } = await add(s.owner, s.ws);
  const { endpoint: rotated, secret } = await api(s.owner.id).webhook.rotateSecret({ endpointId: endpoint.id });
  assert.notEqual(secret, old);
  assert.ok(Math.abs(rotated.previousSecretUntil.getTime() - Date.now() - 24 * HOUR) < MINUTE);
  await discuss(s.owner, s.ws);
  await afterResponse();
  const check = ({ headers, body }, secrets) => {
    const [t, ...signatures] = headers["commons-signature"].split(",");
    assert.deepEqual(signatures, secrets.map((key) => `v1=${signature(key, t.slice(2), body)}`));
  };
  check(received[0], [secret, old]);
  await discuss(s.owner, s.ws, "Later");
  kicks = [];
  const [, second] = await deliveriesOf(endpoint.id);
  await attemptDelivery(second.id, { now: later(25 * HOUR) });
  check(received[1], [secret]);
});

test("send test event pings one endpoint once; redeliver sends the same event again (FR-47)", async () => {
  const s = await setup();
  const { endpoint } = await add(s.owner, s.ws, { events: ["task.created"] });
  const other = await add(s.owner, s.ws);
  answer = { status: 503 };
  const ping = await api(s.owner.id).webhook.test({ endpointId: endpoint.id });
  assert.deepEqual([ping.eventType, ping.status, ping.attempts], ["ping", "PENDING", 0]);
  await afterResponse();
  // A failed test is final and does not count against the endpoint.
  assert.equal((await api(s.owner.id).webhook.delivery({ deliveryId: ping.id })).status, "FAILED");
  assert.equal((await api(s.owner.id).webhook.get({ endpointId: endpoint.id })).status, "active");
  assert.equal((await deliveriesOf(other.endpoint.id)).length, 0);

  answer = { status: 204 };
  const again = await api(s.owner.id).webhook.redeliver({ deliveryId: ping.id });
  assert.notEqual(again.id, ping.id);
  assert.equal(again.eventId, ping.eventId);
  await afterResponse();
  assert.equal(received.length, 2);
  assert.equal(received[0].headers["commons-delivery"], received[1].headers["commons-delivery"]);
  const log = await api(s.owner.id).webhook.deliveries({ endpointId: endpoint.id });
  assert.deepEqual(log.deliveries.map((delivery) => [delivery.id, delivery.status, delivery.lastStatusCode]), [[again.id, "DELIVERED", 204], [ping.id, "FAILED", 503]]);
  // Strangers and members cannot read or resend a delivery.
  await assert.rejects(api(s.outsider.id).webhook.delivery({ deliveryId: ping.id }), { code: "NOT_FOUND" });
  await assert.rejects(api(s.ada.id).webhook.redeliver({ deliveryId: ping.id }), { code: "FORBIDDEN" });

  await api(s.owner.id).webhook.setEnabled({ endpointId: endpoint.id, enabled: false });
  await assert.rejects(api(s.owner.id).webhook.test({ endpointId: endpoint.id }), { code: "PRECONDITION_FAILED" });
  await assert.rejects(api(s.owner.id).webhook.redeliver({ deliveryId: ping.id }), { code: "PRECONDITION_FAILED" });
});

test("the delivery log pages through 30 days, newest first (FR-47)", async () => {
  const s = await setup();
  const { endpoint } = await add(s.owner, s.ws);
  const event = await prisma.webhookEvent.create({ data: { id: `evt_${suffix().slice(0, 24)}`, workspaceId: s.ws.id, type: "ping", payload: {} } });
  const at = Date.now() - HOUR;
  // Pairs share a moment, so the order must fall back to the id.
  await prisma.webhookDelivery.createMany({ data: Array.from({ length: 30 }, (_, index) => ({ endpointId: endpoint.id, eventId: event.id, status: "DELIVERED", createdAt: new Date(at - Math.floor(index / 2) * MINUTE) })) });
  await prisma.webhookDelivery.create({ data: { endpointId: endpoint.id, eventId: event.id, status: "DELIVERED", createdAt: new Date(Date.now() - 31 * 24 * HOUR) } });
  const first = await api(s.owner.id).webhook.deliveries({ endpointId: endpoint.id });
  const second = await api(s.owner.id).webhook.deliveries({ endpointId: endpoint.id, cursor: first.nextCursor });
  assert.deepEqual([first.deliveries.length, second.deliveries.length, second.nextCursor], [25, 5, null]);
  assert.equal(new Set([...first.deliveries, ...second.deliveries].map((delivery) => delivery.id)).size, 30);
  const elsewhere = await add(s.owner, s.ws);
  await assert.rejects(api(s.owner.id).webhook.deliveries({ endpointId: elsewhere.endpoint.id, cursor: first.nextCursor }), { code: "BAD_REQUEST" });
});

test("an endpoint that keeps failing is turned off, its managers are told, and turning it on starts clean (FR-48)", async () => {
  const s = await setup();
  const { endpoint } = await add(s.admin, s.ws);
  answer = { status: 500 };
  await discuss(s.owner, s.ws);
  await afterResponse();
  await discuss(s.owner, s.ws, "Waiting");
  kicks = [];
  const [first, waiting] = await deliveriesOf(endpoint.id);
  // Failing for just under 3 days is not enough; 3 days is.
  const since = (await prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: endpoint.id } })).failingSince;
  await attemptDelivery(first.id, { now: new Date(since.getTime() + 72 * HOUR - MINUTE) });
  assert.equal((await api(s.admin.id).webhook.get({ endpointId: endpoint.id })).enabled, true);
  const due = (await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: first.id } })).nextAttemptAt;
  assert.equal(await attemptDelivery(first.id, { now: due }), "failed");
  const view = await api(s.admin.id).webhook.get({ endpointId: endpoint.id });
  assert.deepEqual([view.status, view.enabled, view.disabledReason], ["off", false, "failing"]);
  // What was waiting is closed, not sent later.
  for (const id of [first.id, waiting.id]) assert.equal((await prisma.webhookDelivery.findUniqueOrThrow({ where: { id } })).status, "FAILED");

  const notice = jobs.find((job) => job.payload.kind === "enterprise_notice").payload;
  assert.equal(notice.type, "WEBHOOK_DISABLED");
  assert.deepEqual(new Set(notice.recipientUserIds), new Set([s.owner.id, s.admin.id]));
  assert.deepEqual((await planEnterpriseNotice(notice)).map((job) => job.recipientUserId).sort(), [s.owner.id, s.admin.id].sort());
  const audit = await prisma.auditEvent.findFirstOrThrow({ where: { workspaceId: s.ws.id, action: "WEBHOOK_DISABLED" } });
  assert.deepEqual([audit.actorType, audit.targetId, audit.details.reason], ["SYSTEM", endpoint.id, "failing"]);

  const events = await prisma.webhookEvent.count({ where: { workspaceId: s.ws.id } });
  await discuss(s.owner, s.ws, "While off");
  assert.equal(await prisma.webhookEvent.count({ where: { workspaceId: s.ws.id } }), events);
  answer = { status: 200 };
  const on = await api(s.admin.id).webhook.setEnabled({ endpointId: endpoint.id, enabled: true });
  assert.deepEqual([on.status, on.failingSince, on.consecutiveFailures], ["active", null, 0]);
  await discuss(s.owner, s.ws, "Back on");
  await afterResponse();
  assert.equal((await deliveriesOf(endpoint.id)).at(-1).status, "DELIVERED");

  // 50 failed deliveries in a row also turn it off; one success starts the count again.
  await prisma.webhookEndpoint.update({ where: { id: endpoint.id }, data: { consecutiveFailures: 49, failingSince: new Date() } });
  await discuss(s.owner, s.ws, "Works");
  await afterResponse();
  assert.equal((await api(s.admin.id).webhook.get({ endpointId: endpoint.id })).consecutiveFailures, 0);
  await prisma.webhookEndpoint.update({ where: { id: endpoint.id }, data: { consecutiveFailures: 49, failingSince: new Date() } });
  answer = { status: 500 };
  await discuss(s.owner, s.ws, "Fiftieth");
  kicks = [];
  const fiftieth = (await deliveriesOf(endpoint.id)).at(-1);
  await prisma.webhookDelivery.update({ where: { id: fiftieth.id }, data: { attempts: 5 } });
  assert.equal(await attemptDelivery(fiftieth.id), "failed");
  assert.equal((await api(s.admin.id).webhook.get({ endpointId: endpoint.id })).disabledReason, "failing");
});

test("every change and attempt tells open tabs, with ids only (FR-76)", async () => {
  const s = await setup();
  const { endpoint } = await withLiveChanges(() => add(s.owner, s.ws));
  const notices = () => published().filter((notice) => notice.k === "webhook.changed");
  assert.deepEqual(notices().map((notice) => [notice.channel, notice.w, notice.x]), [[`ws:${s.ws.id}`, s.ws.id, endpoint.id]]);
  sent.length = 0;
  await withLiveChanges(() => discuss(s.owner, s.ws));
  assert.equal(notices().length, 1);
  sent.length = 0;
  await afterResponse();
  assert.equal(notices().length, 1);
  assert.doesNotMatch(JSON.stringify(published()), /127\.0\.0\.1|Search|evt_/);
});

test("a workspace without endpoints pays one cached read, and a new endpoint is seen at once (NFR-4)", async (t) => {
  const s = await setup();
  await discuss(s.owner, s.ws);
  assert.equal(await redis.get(`wh:has:${s.ws.id}`), "0");
  const { enqueueWebhookEvents } = jiti("../webhooks/outbox.ts");
  // Any query would throw: there is no database client to ask.
  const activity = { id: "a", workspaceId: s.ws.id, actorUserId: s.owner.id, actorLabel: "Olu", kind: "DISCUSSION_CREATED", subjectType: "DISCUSSION", subjectId: "d", summary: {}, via: "APP", viaLabel: null, createdAt: new Date() };
  const times = [];
  for (let index = 0; index < 50; index += 1) {
    const started = performance.now();
    await enqueueWebhookEvents({}, activity);
    times.push(performance.now() - started);
  }
  const median = times.sort((a, b) => a - b)[25];
  t.diagnostic(`enqueue without endpoints: median ${median.toFixed(2)} ms`);
  assert.ok(median < 5, `median ${median} ms`);

  const { endpoint } = await add(s.owner, s.ws);
  await discuss(s.owner, s.ws, "Now");
  assert.equal((await deliveriesOf(endpoint.id)).length, 1);
});
