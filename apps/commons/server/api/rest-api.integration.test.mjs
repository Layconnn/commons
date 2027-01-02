import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// REST API (H7 TDD, test plan; FRD FR-34 to FR-39, NFR-2 to NFR-4) against a
// real database and Redis: who may call it, every endpoint with its scope,
// what each kind of token may read, pages of results, errors, idempotent
// writes "via API", rate limit headers, and list times on 10,000 items.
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
const { bumpCapabilityVersion } = jiti("../enterprise/capabilities.ts");
const { handleRest } = jiti("../rest/router.ts");
const { ENDPOINT_LIST } = jiti("../rest/endpoints.ts");

const { notificationQueue } = jiti("../queue/notification.queue.ts");
notificationQueue.add = async (_name, _payload, options) => ({ id: options?.jobId });

const sent = [];
setLiveDriverForTests({
  name: "local",
  publish: async (batches) => { sent.push(...batches); },
  revokeUser: async () => undefined,
  publishDoc: async () => undefined,
});
beforeEach(() => { sent.length = 0; setRateLimitStore({ limit: async () => ({ success: true }) }); });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `api-${suffix()}`, headers: new Headers(),
    requestMethod: "POST", ip: null, responseHeaders: new Headers(),
  });
}

async function user(name) {
  const unique = suffix();
  const created = await prisma.user.create({ data: { email: `${unique}@example.test`, username: `ap_${unique.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

async function workspaceOf(owner, members = {}) {
  const ws = await api(owner.id).workspace.create({ name: "Acme Platform", slug: `ap-${suffix().slice(0, 20)}` });
  for (const [role, people] of Object.entries(members)) {
    for (const person of people) await prisma.workspaceMember.create({ data: { workspaceId: ws.id, userId: person.id, role } });
  }
  return ws;
}

// One REST request as a caller would make it, and what came back.
async function rest(token, method, path, { body, headers = {} } = {}) {
  const response = await handleRest(new Request(`http://localhost:3000/api/v1${path}`, {
    method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  }));
  return { status: response.status, headers: response.headers, body: await response.json() };
}

after(async () => {
  setLiveDriverForTests(undefined);
  setRateLimitStore(null);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

// Fixed lengths: the id and the secret may themselves hold "_".
const idOf = (token) => token.replace(/^cmns_(pat|ws)_/, "").slice(0, 12);
const secretOf = (token) => token.slice(-43);
const personal = async (who, workspaceIds, scopes = ["read", "discussions:write", "decisions:write"]) =>
  (await api(who.id).apiToken.createPersonal({ name: "ci-bot", workspaceIds, scopes, expiresInDays: 30 })).secret;
const workspaceToken = async (who, ws, scopes = ["read"]) =>
  (await api(who.id).apiToken.createWorkspace({ workspaceId: ws.id, name: "Dashboard", scopes, expiresInDays: 30 })).secret;
const propose = (who, ws, discussionId, overrides = {}) => api(who.id).decision.create({ workspaceId: ws.id, sourceDiscussionId: discussionId, idempotencyKey: randomUUID(), question: "Which database?", outcome: "Use PostgreSQL", rationale: "One database to run", ...overrides });

async function setup() {
  const [olu, amy, ada, gus, out] = await Promise.all(["Olu Owner", "Amy Admin", "Ada Lovelace", "Gus Guest", "Out Sider"].map(user));
  const ws = await workspaceOf(olu, { ADMIN: [amy], MEMBER: [ada], GUEST: [gus] });
  const discussion = await api(olu.id).discussion.create({ workspaceId: ws.id, title: "Databases", body: "Which one should we run?" });
  const comment = await api(amy.id).comment.create({ discussionId: discussion.id, body: "PostgreSQL." });
  const decision = await propose(olu, ws, discussion.id);
  const page = await api(olu.id).page.create({ workspaceId: ws.id, title: "Runbook" });
  const task = await api(olu.id).task.create({ workspaceId: ws.id, title: "Write the migration", decisionId: decision.id });
  return { olu, amy, ada, gus, out, ws, discussion, comment, decision, page, task };
}

const pathOf = (path, s) => path
  .replace("/workspaces/{id}", `/workspaces/${s.ws.id}`).replace("/decisions/{id}", `/decisions/${s.decision.id}`).replace("/discussions/{id}", `/discussions/${s.discussion.id}`)
  .replace("/pages/{id}", `/pages/${s.page.id}`).replace("/tasks/{id}", `/tasks/${s.task.id}`);
const bodyOf = (operation, s) => ({
  proposeDecision: { discussionId: s.discussion.id, question: "Do we cache?" },
  createDiscussion: { title: "From a script", body: "Hello" },
  createReply: { body: "From a script" },
})[operation];

test("only a working API token is accepted, and nothing says why one is not (FR-34, NFR-3)", async (t) => {
  const s = await setup();
  const secret = await personal(s.ada, [s.ws.id]);
  const id = idOf(secret);
  const expired = await personal(s.ada, [s.ws.id]);
  await prisma.apiToken.update({ where: { id: idOf(expired) }, data: { expiresAt: new Date(Date.now() - 1000) } });
  const answers = [];
  const logged = t.mock.method(console, "error", () => undefined);
  const logs = [t.mock.method(console, "log", () => undefined), t.mock.method(console, "warn", () => undefined), t.mock.method(console, "info", () => undefined), logged];
  for (const token of [null, "nonsense", `cmns_pat_${id}_${"x".repeat(43)}`, secret.replace("cmns_pat_", "cmns_ws_"), expired]) {
    const answer = await rest(token, "GET", "/me");
    assert.equal(answer.status, 401);
    assert.equal(answer.body.error.code, "unauthorized");
    assert.equal(answer.headers.get("x-request-id"), answer.body.error.requestId);
    if (token) answers.push(answer.body.error.message);
  }
  assert.equal(new Set(answers).size, 1);
  // A signed-in browser's cookie is not a way in.
  assert.equal((await rest(null, "GET", "/me", { headers: { cookie: "access_token=anything" } })).status, 401);

  const me = await rest(secret, "GET", "/me");
  assert.deepEqual([me.body.kind, me.body.user.id, me.body.workspace, me.body.token.name], ["person", s.ada.id, null, "ci-bot"]);
  assert.equal(JSON.stringify(me.body).includes("@example.test"), false);
  const part = secretOf(secret);
  assert.equal(JSON.stringify(logs.map((log) => log.mock.calls.map((call) => call.arguments))).includes(part), false);

  // Losing USE_API, the membership or the account stops it at once.
  const list = `/workspaces/${s.ws.id}/decisions`;
  assert.equal((await rest(secret, "GET", list)).status, 200);
  await prisma.capabilityPolicy.create({ data: { workspaceId: s.ws.id, capability: "USE_API", lowestRole: "ADMIN" } });
  await bumpCapabilityVersion(s.ws.id);
  assert.equal((await rest(secret, "GET", list)).body.error.code, "forbidden");
  assert.equal((await rest(secret, "GET", `/decisions/${s.decision.id}`)).status, 403);
  await prisma.capabilityPolicy.deleteMany({ where: { workspaceId: s.ws.id } });
  await bumpCapabilityVersion(s.ws.id);
  await api(s.olu.id).workspace.removeMember({ workspaceId: s.ws.id, userId: s.ada.id });
  assert.equal((await rest(secret, "GET", list)).status, 403);
  // Outside, an item's id reveals nothing.
  assert.equal((await rest(secret, "GET", `/decisions/${s.decision.id}`)).status, 404);
  await prisma.user.update({ where: { id: s.ada.id }, data: { closedAt: new Date() } });
  assert.equal((await rest(secret, "GET", "/me")).body.error.code, "forbidden");
});

test("every endpoint answers in its documented shape, and refuses a token without its scope (FR-35, FR-36)", async () => {
  const s = await setup();
  const all = await personal(s.ada, "all");
  const reader = await workspaceToken(s.amy, s.ws);
  const auditor = await workspaceToken(s.amy, s.ws, ["audit:read"]);
  const stranger = await personal(await (async () => { await workspaceOf(s.out); return s.out; })(), "all");
  for (const [operation, endpoint] of ENDPOINT_LIST) {
    const path = pathOf(endpoint.path, s);
    const options = endpoint.body ? { body: bodyOf(operation, s) } : {};
    const token = endpoint.scope === "audit:read" ? auditor : all;
    const answer = await rest(token, endpoint.method, path, options);
    assert.equal(answer.status, endpoint.method === "POST" ? 201 : 200, `${operation}: ${JSON.stringify(answer.body)}`);
    // Strict both ways: what is returned is exactly what is documented.
    assert.deepEqual(endpoint.response.parse(answer.body), answer.body, operation);
    assert.equal(JSON.stringify(answer.body).includes("@example.test"), false, operation);
    if (!endpoint.scope) continue;
    const refused = await rest(endpoint.scope === "read" ? auditor : reader, endpoint.method, path, options);
    assert.equal(refused.status, 403, operation);
    assert.equal(refused.body.error.code, "insufficient_scope", operation);
    if (endpoint.within && endpoint.scope !== "audit:read") {
      const outside = await rest(stranger, endpoint.method, path, options);
      assert.equal(outside.status, endpoint.within === "workspace" ? 403 : 404, operation);
    }
    if (endpoint.scope === "read") assert.equal((await rest(reader, endpoint.method, path)).status, 200, operation);
  }
});

test("a workspace token reads only what every member can; a personal token reads what its person can (FR-36, NFR-2)", async () => {
  const s = await setup();
  const reader = await workspaceToken(s.olu, s.ws);
  const mine = await personal(s.ada, [s.ws.id]);
  const hidden = await api(s.ada.id).page.create({ workspaceId: s.ws.id, title: "Salaries", private: true });
  const child = await api(s.ada.id).page.create({ workspaceId: s.ws.id, title: "Open child" });
  await prisma.page.update({ where: { id: child.id }, data: { parentId: hidden.id } });
  const listed = async (token) => (await rest(token, "GET", `/workspaces/${s.ws.id}/pages`)).body.data;
  assert.ok((await listed(mine)).some((page) => page.id === hidden.id));
  const open = await listed(reader);
  assert.equal(open.some((page) => page.id === hidden.id), false);
  // The private parent isn't named either.
  assert.equal(open.find((page) => page.id === child.id).parentId, null);
  assert.equal((await rest(reader, "GET", `/pages/${hidden.id}`)).status, 404);
  assert.equal((await rest(await personal(s.amy, [s.ws.id]), "GET", `/pages/${hidden.id}`)).status, 404);
  assert.equal((await rest(mine, "GET", `/pages/${hidden.id}`)).status, 200);

  // A page reads as Markdown.
  const contentJson = { type: "doc", content: [{ type: "heading", attrs: { level: 2, blockId: "h1" }, content: [{ type: "text", text: "Restore" }] }, { type: "paragraph", attrs: { blockId: "p1" }, content: [{ type: "text", text: "Call the on-call person." }] }] };
  const { lastSeq } = await prisma.page.findUniqueOrThrow({ where: { id: s.page.id }, select: { lastSeq: true } });
  await prisma.page.update({ where: { id: s.page.id }, data: { contentJson, derivedSeq: lastSeq } });
  const page = await rest(reader, "GET", `/pages/${s.page.id}`);
  assert.match(page.body.markdown, /## Restore\n+Call the on-call person\./);

  // A decision from a private channel names it only to people in the channel.
  const channel = await prisma.conversation.create({ data: { workspaceId: s.ws.id, kind: "PRIVATE_CHANNEL", name: `salaries-${suffix().slice(0, 8)}`, createdById: s.ada.id, createdByLabel: "Ada", memberCount: 1 } });
  await prisma.conversationMember.create({ data: { conversationId: channel.id, workspaceId: s.ws.id, userId: s.ada.id } });
  const message = await api(s.ada.id).message.send({ workspaceId: s.ws.id, conversationId: channel.id, body: "Raise everyone", clientNonce: randomUUID() });
  const quiet = await api(s.ada.id).decision.create({ workspaceId: s.ws.id, question: "Do we raise pay?", idempotencyKey: randomUUID(), sourceMessageId: (message.item ?? message).id });
  const sourceFor = async (token) => (await rest(token, "GET", `/decisions/${quiet.id}`)).body.source;
  for (const token of [reader, await personal(s.amy, [s.ws.id])]) assert.deepEqual(await sourceFor(token), { kind: "conversation", title: "A private conversation", id: null, url: null });
  assert.equal((await sourceFor(mine)).id, channel.id);
  // Members only, never the guest.
  const members = (await rest(reader, "GET", `/workspaces/${s.ws.id}/members`)).body.data;
  assert.deepEqual(new Set(members.map((member) => member.id)), new Set([s.olu.id, s.amy.id, s.ada.id]));
});

test("lists filter and page without repeats or gaps (FR-35, FR-37)", async () => {
  const s = await setup();
  const token = await personal(s.ada, [s.ws.id]);
  const base = `/workspaces/${s.ws.id}`;
  const made = [s.decision.id];
  for (let index = 0; index < 4; index += 1) made.push((await propose(s.olu, s.ws, s.discussion.id, { question: `Question ${index}?`, outcome: index === 2 ? "Use Kafka" : "Use SQS" })).id);
  const seen = [];
  let cursor = null;
  do {
    const page = await rest(token, "GET", `${base}/decisions?limit=2${cursor ? `&cursor=${cursor}` : ""}`);
    assert.ok(page.body.data.length <= 2);
    seen.push(...page.body.data.map((decision) => decision.id));
    cursor = page.body.nextCursor;
  } while (cursor);
  assert.equal(seen.length, 5);
  assert.deepEqual(new Set(seen), new Set(made));

  const ids = async (query) => (await rest(token, "GET", `${base}/decisions?${query}`)).body.data.map((decision) => decision.id);
  assert.deepEqual(await ids("q=kafka"), [made[3]]);
  assert.deepEqual(await ids("status=DECIDED"), []);
  assert.deepEqual(await ids(`updatedSince=${encodeURIComponent(new Date(Date.now() + 60_000).toISOString())}`), []);
  const team = await prisma.team.create({ data: { workspaceId: s.ws.id, name: "Data", handle: `data-${suffix().slice(0, 8)}`, createdByLabel: "Olu" } });
  await prisma.decision.update({ where: { id: made[1] }, data: { teamId: team.id } });
  assert.deepEqual(await ids(`team=${team.handle}`), [made[1]]);
  assert.deepEqual(await ids(`team=${team.id}`), [made[1]]);
  assert.deepEqual((await rest(token, "GET", `${base}/tasks?decision=${s.decision.id}`)).body.data.map((task) => task.id), [s.task.id]);

  for (const [query, field] of [["limit=0", "limit"], ["limit=101", "limit"], ["status=MAYBE", "status"], ["cursor=!!", "cursor"]]) {
    const refused = await rest(token, "GET", `${base}/decisions?${query}`);
    assert.equal(refused.status, 400, query);
    assert.equal(refused.body.error.code, "invalid_request");
    assert.ok(field in refused.body.error.fields, query);
  }
  for (const [method, path] of [["GET", "/nothing"], ["DELETE", `/decisions/${s.decision.id}`], ["GET", "/decisions/not-an-id!"]]) assert.equal((await rest(token, method, path)).body.error.code, "not_found");
});

test("writes are the person's, via API, live, and validated (FR-36, FR-37, FR-39)", async () => {
  const s = await setup();
  const token = await personal(s.ada, [s.ws.id]);
  sent.length = 0;
  const created = await rest(token, "POST", `/workspaces/${s.ws.id}/decisions`, { body: { discussionId: s.discussion.id, question: "Do we cache?", outcome: "Yes" } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.deepEqual([created.body.status, created.body.createdBy.id, created.body.createdBy.via, created.body.source.id], ["PROPOSED", s.ada.id, "API", s.discussion.id]);
  const event = await prisma.activityEvent.findFirstOrThrow({ where: { workspaceId: s.ws.id, kind: "DECISION_PROPOSED", subjectId: created.body.id } });
  assert.deepEqual([event.actorUserId, event.via, event.viaRef, event.viaLabel], [s.ada.id, "API", idOf(token), "ci-bot"]);
  assert.ok(published().some((notice) => notice.w === s.ws.id && notice.k.startsWith("decision.")));
  // The record in the app says so too.
  assert.equal((await api(s.olu.id).decision.getById({ workspaceId: s.ws.id, decisionId: created.body.id })).createdVia, "API");

  const discussion = await rest(token, "POST", `/workspaces/${s.ws.id}/discussions`, { body: { title: "From a script", body: "Hello" } });
  assert.deepEqual([discussion.status, discussion.body.author.via, discussion.body.replyCount], [201, "API", 0]);
  const reply = await rest(token, "POST", `/discussions/${discussion.body.id}/replies`, { body: { body: "And a reply" } });
  assert.deepEqual([reply.status, reply.body.author.id], [201, s.ada.id]);
  const nested = await rest(token, "POST", `/discussions/${discussion.body.id}/replies`, { body: { body: "Under it", parentId: reply.body.id } });
  assert.equal(nested.body.parentId, reply.body.id);
  assert.deepEqual((await rest(token, "GET", `/discussions/${discussion.body.id}`)).body.replies.data.map((item) => item.id), [reply.body.id, nested.body.id]);

  for (const [body, field] of [[{ discussionId: s.discussion.id }, "question"], [{ discussionId: s.discussion.id, question: "Why?", status: "DECIDED" }, "status"]]) {
    const refused = await rest(token, "POST", `/workspaces/${s.ws.id}/decisions`, { body });
    assert.equal(refused.status, 400);
    assert.ok(field in refused.body.error.fields, JSON.stringify(refused.body));
  }
  assert.equal((await rest(token, "POST", `/workspaces/${s.ws.id}/discussions`, { body: "{not json" })).body.error.code, "invalid_request");
  assert.equal((await rest(token, "POST", `/workspaces/${s.ws.id}/discussions`, { body: { title: "Too big", body: "x".repeat(200_000) } })).status, 400);
  // The person's own capabilities still apply.
  await prisma.capabilityPolicy.create({ data: { workspaceId: s.ws.id, capability: "CREATE_DISCUSSION", lowestRole: "ADMIN" } });
  await bumpCapabilityVersion(s.ws.id);
  assert.equal((await rest(token, "POST", `/workspaces/${s.ws.id}/discussions`, { body: { title: "Not allowed", body: "Hello" } })).body.error.code, "forbidden");
});

test("an Idempotency-Key makes a retry return the first answer (FR-37)", async () => {
  const s = await setup();
  const token = await personal(s.ada, [s.ws.id]);
  const path = `/workspaces/${s.ws.id}/discussions`;
  const body = { title: "Once only", body: "Hello" };
  const headers = { "idempotency-key": `release-${suffix()}` };
  const first = await rest(token, "POST", path, { body, headers });
  const again = await rest(token, "POST", path, { body, headers });
  assert.equal(again.status, 201);
  assert.deepEqual(again.body, first.body);
  assert.equal(again.headers.get("idempotent-replayed"), "true");
  assert.equal(await prisma.discussion.count({ where: { workspaceId: s.ws.id, title: "Once only" } }), 1);
  assert.equal((await rest(token, "POST", path, { body: { ...body, body: "Different" }, headers })).status, 409);
  // Another token may use the same key.
  assert.equal((await rest(await personal(s.amy, [s.ws.id]), "POST", path, { body: { ...body, title: "Another token" }, headers })).status, 201);
  // At the same time: one is made, the other waits its turn.
  const race = { "idempotency-key": `race-${suffix()}` };
  const results = await Promise.all([1, 2].map(() => rest(token, "POST", path, { body: { ...body, title: "At once" }, headers: race })));
  assert.ok(results.every((result) => result.status === 201 || result.status === 409));
  assert.equal(await prisma.discussion.count({ where: { workspaceId: s.ws.id, title: "At once" } }), 1);
  // A refused request keeps its key free to correct.
  const fix = { "idempotency-key": `fix-${suffix()}` };
  assert.equal((await rest(token, "POST", path, { body: { title: "x", body: "Hello" }, headers: fix })).status, 400);
  assert.equal((await rest(token, "POST", path, { body: { title: "Fixed now", body: "Hello" }, headers: fix })).status, 201);
  assert.equal((await rest(token, "POST", path, { body, headers: { "idempotency-key": "short" } })).status, 400);
  const ttl = await redis.keys(`idem:${idOf(token)}:*`).then((keys) => redis.ttl(keys[0]));
  assert.ok(ttl > 86_000 && ttl <= 86_400);
});

test("rate limits: three budgets, headers on every answer, 429 with Retry-After (FR-38)", async () => {
  const s = await setup();
  const token = await personal(s.ada, [s.ws.id]);
  const reset = Date.now() + 42_000;
  const used = new Map();
  setRateLimitStore({ limit: async (options, identifier) => {
    const key = `${options.routeKey}|${identifier}`;
    const count = (used.get(key) ?? 0) + 1;
    used.set(key, count);
    return { success: count <= options.limit, remaining: Math.max(0, options.limit - count), reset };
  } });
  const path = `/workspaces/${s.ws.id}/discussions`;
  const read = await rest(token, "GET", path);
  assert.deepEqual(["limit", "remaining", "reset"].map((name) => read.headers.get(`x-ratelimit-${name}`)), ["120", "119", String(Math.ceil(reset / 1000))]);
  let write;
  for (let index = 0; index < 30; index += 1) write = await rest(token, "POST", path, { body: {} });
  assert.deepEqual([write.status, write.headers.get("x-ratelimit-limit"), write.headers.get("x-ratelimit-remaining")], [400, "30", "0"]);
  const refused = await rest(token, "POST", path, { body: {} });
  assert.equal(refused.status, 429);
  assert.equal(refused.body.error.code, "rate_limited");
  assert.ok(Number(refused.headers.get("retry-after")) > 35 && Number(refused.headers.get("retry-after")) <= 42);
  // Reading still works, and the workspace has its own budget.
  assert.equal((await rest(token, "GET", path)).status, 200);
  used.set(`api-workspace|key:${s.ws.id}`, 600);
  const full = await rest(await personal(s.amy, [s.ws.id]), "GET", path);
  assert.deepEqual([full.status, full.headers.get("x-ratelimit-limit")], [429, "600"]);
});

test("the audit log: both sources in one timeline, with filters, and no private titles (FR-35, FR-28)", async () => {
  const s = await setup();
  const token = await workspaceToken(s.olu, s.ws, ["audit:read"]);
  const hidden = await api(s.ada.id).page.create({ workspaceId: s.ws.id, title: "Secret plans" });
  await prisma.page.update({ where: { id: hidden.id }, data: { access: "PRIVATE" } });
  const writer = await personal(s.ada, [s.ws.id]);
  await rest(writer, "POST", `/workspaces/${s.ws.id}/discussions`, { body: { title: "Via a script", body: "Hello" } });
  const get = async (query = "") => {
    const answer = await rest(token, "GET", `/workspaces/${s.ws.id}/audit?${query}`);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body;
  };
  const whole = (await get("limit=100")).data;
  assert.deepEqual(new Set(whole.map((entry) => entry.source)), new Set(["activity", "admin"]));
  assert.equal(JSON.stringify(whole).includes("Secret plans"), false);
  assert.deepEqual(whole.map((entry) => entry.at), whole.map((entry) => entry.at).sort().reverse());
  // Paged, it is the same list.
  const paged = [];
  let cursor = null;
  do {
    const page = await get(`limit=3${cursor ? `&cursor=${cursor}` : ""}`);
    paged.push(...page.data.map((entry) => entry.id));
    cursor = page.nextCursor;
  } while (cursor);
  assert.deepEqual(paged, whole.map((entry) => entry.id));

  assert.deepEqual((await get("via=API")).data.map((entry) => entry.target.label), ["Via a script"]);
  assert.ok((await get(`people=${s.amy.id}`)).data.every((entry) => entry.actor.id === s.amy.id));
  assert.ok((await get("actions=API_TOKEN_CREATED")).data.length >= 2);
  assert.ok((await get(`item=${s.decision.id}`)).data.every((entry) => entry.target.id === s.decision.id));
  assert.deepEqual((await get("item=Secret")).data, []);
  assert.deepEqual((await get(`from=${encodeURIComponent(new Date(Date.now() + 60_000).toISOString())}`)).data, []);
  assert.ok((await get("area=integrations")).data.every((entry) => entry.area === "integrations"));
});

test("lists answer in under 400 ms at p95 on 10,000 items (NFR-4)", async () => {
  const s = await setup();
  const token = await workspaceToken(s.olu, s.ws);
  for (let start = 0; start < 10_000; start += 1000) {
    await prisma.decision.createMany({ data: Array.from({ length: 1000 }, (_, index) => ({
      workspaceId: s.ws.id, sourceDiscussionTitle: "Databases", createdById: s.olu.id, createdByLabel: "Olu Owner", idempotencyKey: randomUUID(),
      question: `Question ${start + index}`, outcome: "An answer of a usual length, with a reason or two.", rationale: "Because it is simpler to run.",
    })) });
    await prisma.activityEvent.createMany({ data: Array.from({ length: 1000 }, (_, index) => ({
      workspaceId: s.ws.id, actorUserId: s.olu.id, actorLabel: "Olu Owner", kind: "DECISION_PROPOSED", subjectType: "DECISION", subjectId: s.decision.id, summary: { question: `Question ${start + index}` },
    })) });
  }
  await prisma.$executeRaw`ANALYZE "Decision"`;
  await prisma.$executeRaw`ANALYZE "ActivityEvent"`;
  const base = `/workspaces/${s.ws.id}`;
  for (const path of [`${base}/decisions?limit=100`, `${base}/decisions?q=reason`, `${base}/activity`]) {
    const timings = [];
    for (let run = 0; run < 25; run += 1) {
      const started = performance.now();
      assert.equal((await rest(token, "GET", path)).status, 200);
      timings.push(performance.now() - started);
    }
    const p95 = timings.slice(5).sort((a, b) => a - b)[18];
    assert.ok(p95 < 400, `${path}: ${p95.toFixed(0)} ms`);
  }
});
