import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// API tokens (H7 TDD, test plan; FRD FR-32 to FR-34, NFR-3) against a real
// database: personal and workspace tokens are created, listed and revoked by
// the right people only, the token is stored as a hash and returned once,
// limits hold under concurrency, and an admin can stop a member's token in
// their own workspace.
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

const personal = (who, workspaceIds, overrides = {}) => api(who.id).apiToken.createPersonal({ name: "Weekly report", workspaceIds, scopes: ["read"], expiresInDays: 30, ...overrides });
const workspaceToken = (who, ws, overrides = {}) => api(who.id).apiToken.createWorkspace({ workspaceId: ws.id, name: "Dashboard", scopes: ["read"], expiresInDays: 90, ...overrides });
const events = (ws, action) => prisma.auditEvent.findMany({ where: { workspaceId: ws.id, action }, orderBy: { createdAt: "asc" } });

async function setup() {
  const [olu, amy, ada, gus, out] = await Promise.all(["Olu Owner", "Amy Admin", "Ada Lovelace", "Gus Guest", "Out Sider"].map(user));
  const ws = await workspaceOf(olu, { ADMIN: [amy], MEMBER: [ada], GUEST: [gus] });
  return { olu, amy, ada, gus, out, ws };
}

test("a personal token is shown once, stored as a hash and written to each workspace's admin log (FR-32, NFR-3)", async () => {
  const s = await setup();
  const second = await workspaceOf(s.ada);
  const { token, secret } = await personal(s.ada, [s.ws.id, second.id], { scopes: ["read", "decisions:write"] });
  assert.match(secret, /^cmns_pat_[A-Za-z0-9_-]{12}_[A-Za-z0-9_-]{43}$/);
  assert.equal(secret.startsWith(token.prefix.replace("…", "")), true);
  assert.equal(secret.endsWith(token.lastFour), true);
  assert.deepEqual(token.workspaces.map((workspace) => workspace.id).sort(), [s.ws.id, second.id].sort());
  const row = await prisma.apiToken.findUniqueOrThrow({ where: { id: token.id } });
  const days = (row.expiresAt.getTime() - Date.now()) / 86_400_000;
  assert.ok(days > 29.9 && days <= 30);
  const part = secret.slice(-43);
  assert.equal(JSON.stringify(row).includes(part), false);

  for (const ws of [s.ws, second]) {
    const [event] = await events(ws, "API_TOKEN_CREATED");
    assert.equal(event.targetId, token.id);
    assert.equal(event.actorUserId, s.ada.id);
    assert.deepEqual(event.details.scopes, ["read", "decisions:write"]);
    assert.equal(JSON.stringify(event).includes(part), false);
  }
  // The owner's tabs and both workspaces' API pages refresh; notices carry ids only.
  const notices = published().filter((notice) => notice.k === "apitoken.changed");
  assert.deepEqual(new Set(notices.flatMap((notice) => notice.w ?? [])), new Set([s.ws.id, second.id]));
  assert.ok(notices.some((notice) => notice.u === s.ada.id));
  assert.equal(JSON.stringify(notices).includes("Weekly report"), false);

  const mine = await api(s.ada.id).apiToken.listMine();
  assert.deepEqual(mine.map((item) => item.id), [token.id]);
  assert.equal(JSON.stringify(mine).includes(part), false);
  assert.deepEqual(await api(s.amy.id).apiToken.listMine(), []);

  // Only the owner revokes it, once; the next request is refused.
  assert.equal((await rest(secret, "GET", "/me")).status, 200);
  await assert.rejects(api(s.amy.id).apiToken.revokeMine({ tokenId: token.id }), { code: "NOT_FOUND" });
  await api(s.ada.id).apiToken.revokeMine({ tokenId: token.id });
  await api(s.ada.id).apiToken.revokeMine({ tokenId: token.id });
  assert.equal((await events(s.ws, "API_TOKEN_REVOKED")).length, 1);
  assert.deepEqual(await api(s.ada.id).apiToken.listMine(), []);
  assert.equal((await rest(secret, "GET", "/me")).body.error.code, "unauthorized");
});

test("a personal token needs USE_API in every workspace it names (FR-32)", async () => {
  const s = await setup();
  for (const who of [s.gus, s.out]) {
    await assert.rejects(personal(who, [s.ws.id]), { code: "FORBIDDEN" });
    await assert.rejects(personal(who, "all"), { code: "FORBIDDEN" });
  }
  await prisma.capabilityPolicy.create({ data: { workspaceId: s.ws.id, capability: "USE_API", lowestRole: "ADMIN" } });
  await bumpCapabilityVersion(s.ws.id);
  await assert.rejects(personal(s.ada, [s.ws.id]), { code: "FORBIDDEN" });
  const own = await workspaceOf(s.ada);
  await assert.rejects(personal(s.ada, [own.id, s.ws.id]), { code: "FORBIDDEN" });
  // "All" reaches, and is recorded in, only the ones that allow it.
  const { token } = await personal(s.ada, "all");
  assert.equal(token.workspaces, "all");
  assert.equal((await events(own, "API_TOKEN_CREATED")).length, 1);
  assert.equal((await events(s.ws, "API_TOKEN_CREATED")).length, 0);
  assert.deepEqual((await api(s.olu.id).apiToken.listWorkspace({ workspaceId: s.ws.id })).personalTokens, []);
});

test("at most 20 active tokens a person and a workspace, even when created at once (FR-32, FR-33)", async () => {
  const s = await setup();
  const expiresAt = new Date(Date.now() + 86_400_000);
  const rows = (data) => Array.from({ length: 19 }, (_, index) => ({ id: suffix().slice(0, 12), name: `Token ${index}`, scopes: ["read"], secretHash: suffix(), lastFour: "abcd", createdById: s.olu.id, createdByLabel: "Olu Owner", expiresAt, ...data }));
  await prisma.apiToken.createMany({ data: [
    ...rows({ kind: "PERSONAL", userId: s.olu.id, allWorkspaces: true, workspaceIds: [] }),
    ...rows({ kind: "WORKSPACE", workspaceId: s.ws.id }),
    // Ended ones don't count.
    { ...rows({ kind: "WORKSPACE", workspaceId: s.ws.id })[0], id: suffix().slice(0, 12), expiresAt: new Date(Date.now() - 1000) },
  ] });
  for (const create of [() => personal(s.olu, [s.ws.id]), () => workspaceToken(s.olu, s.ws)]) {
    const results = await Promise.allSettled([create(), create()]);
    assert.deepEqual(results.map((result) => result.status).sort(), ["fulfilled", "rejected"]);
    assert.equal(results.find((result) => result.status === "rejected").reason.code, "PRECONDITION_FAILED");
  }
});

test("workspace tokens need MANAGE_INTEGRATIONS, and audit:read needs the audit log (FR-33)", async () => {
  const s = await setup();
  for (const who of [s.ada, s.gus, s.out]) {
    await assert.rejects(workspaceToken(who, s.ws), (error) => error.code === "FORBIDDEN" || error.code === "NOT_FOUND");
    await assert.rejects(api(who.id).apiToken.listWorkspace({ workspaceId: s.ws.id }), (error) => error.code === "FORBIDDEN" || error.code === "NOT_FOUND");
  }
  await assert.rejects(workspaceToken(s.amy, s.ws, { scopes: ["decisions:write"] }), { code: "BAD_REQUEST" });
  const { token, secret } = await workspaceToken(s.amy, s.ws, { scopes: ["read", "audit:read"] });
  assert.match(secret, /^cmns_ws_/);
  // Integrations granted without the audit log: the token can't see more than its creator.
  await prisma.capabilityGrant.create({ data: { workspaceId: s.ws.id, capability: "MANAGE_INTEGRATIONS", userId: s.ada.id } });
  await bumpCapabilityVersion(s.ws.id);
  await workspaceToken(s.ada, s.ws);
  await assert.rejects(workspaceToken(s.ada, s.ws, { scopes: ["audit:read"] }), { code: "FORBIDDEN" });

  const view = await api(s.olu.id).apiToken.listWorkspace({ workspaceId: s.ws.id });
  assert.equal(view.workspaceTokens.length, 2);
  assert.equal(view.workspaceTokens.find((item) => item.id === token.id).owner.label, "Amy Admin");
  await api(s.olu.id).apiToken.revokeWorkspace({ workspaceId: s.ws.id, tokenId: token.id });
  assert.equal((await rest(secret, "GET", "/me")).status, 401);
  assert.equal((await events(s.ws, "API_TOKEN_REVOKED")).length, 1);
});

test("an admin stops a member's personal token in their workspace only (FR-33)", async () => {
  const s = await setup();
  const other = await workspaceOf(s.ada);
  const { token, secret } = await personal(s.ada, [s.ws.id, other.id]);
  const [seen] = (await api(s.amy.id).apiToken.listWorkspace({ workspaceId: s.ws.id })).personalTokens;
  // Who made it, never where else it works.
  assert.equal(seen.owner.id, s.ada.id);
  assert.deepEqual(seen.workspaces.map((workspace) => workspace.id), [s.ws.id]);
  assert.equal(seen.blockedHere, false);

  const admin = await user("Ann Admin");
  const elsewhere = await workspaceOf(admin);
  await assert.rejects(api(admin.id).apiToken.revokeWorkspace({ workspaceId: elsewhere.id, tokenId: token.id }), { code: "NOT_FOUND" });
  await assert.rejects(api(s.ada.id).apiToken.revokeWorkspace({ workspaceId: s.ws.id, tokenId: token.id }), { code: "FORBIDDEN" });
  sent.length = 0;
  await api(s.amy.id).apiToken.revokeWorkspace({ workspaceId: s.ws.id, tokenId: token.id });
  const notices = published().filter((notice) => notice.k === "apitoken.changed");
  assert.ok(notices.some((notice) => notice.w === s.ws.id) && notices.some((notice) => notice.u === s.ada.id));

  assert.equal((await rest(secret, "GET", `/workspaces/${s.ws.id}/decisions`)).body.error.code, "forbidden");
  assert.equal((await rest(secret, "GET", `/workspaces/${other.id}/decisions`)).status, 200);
  assert.deepEqual((await rest(secret, "GET", "/workspaces")).body.data.map((workspace) => workspace.id), [other.id]);
  const [mine] = await api(s.ada.id).apiToken.listMine();
  assert.deepEqual(mine.blockedIn, ["Acme Platform"]);
  assert.equal((await api(s.olu.id).apiToken.listWorkspace({ workspaceId: s.ws.id })).personalTokens[0].blockedHere, true);
});
