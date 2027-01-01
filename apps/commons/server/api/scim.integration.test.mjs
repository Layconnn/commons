import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, beforeEach } from "node:test";

import createJiti from "jiti";

// SCIM (H7 TDD, test plan; FRD FR-64 to FR-69, NFR-3, NFR-11, NFR-14) against
// a real database, through the route itself: who may make tokens, discovery,
// lists with filters and paging, creating new and existing people, replacing
// and patching in the forms Okta and Microsoft Entra ID send, deactivation
// with its sessions and managed accounts, reactivation, deletion, the owner's
// protection, other workspaces, limits, errors, the audit trail and notices.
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
const { liveSessionIds } = jiti("../middleware/auth.ts");
const { startSession } = jiti("../services/auth.service.ts");
const { planEnterpriseNotice } = jiti("../services/enterprise-notifications/notice.ts");
const { handleScim } = jiti("../scim/router.ts");

// Limits are off here unless a test sets one.
const unlimited = { limit: async () => ({ success: true }) };
setRateLimitStore(unlimited);
const { notificationQueue } = jiti("../queue/notification.queue.ts");
const jobs = [];
notificationQueue.add = async (name, payload, options) => { jobs.push({ name, payload }); return { id: options?.jobId }; };

const sent = [];
const revoked = [];
setLiveDriverForTests({
  name: "local",
  publish: async (batches) => { sent.push(...batches); },
  revokeUser: async (userId) => { revoked.push(userId); },
  publishDoc: async () => undefined,
});
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => notice.k));

beforeEach(() => { sent.length = 0; revoked.length = 0; jobs.length = 0; setRateLimitStore(unlimited); });

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const domains = [];

const USER = "urn:ietf:params:scim:schemas:core:2.0:User";
const PATCH = "urn:ietf:params:scim:api:messages:2.0:PatchOp";
const ERROR = "urn:ietf:params:scim:api:messages:2.0:Error";
const LIST = "urn:ietf:params:scim:api:messages:2.0:ListResponse";
const BASE = "https://commons.test/api/scim/v2";

function api(userId) {
  return appRouter.createCaller({
    user: { id: userId }, requestId: `scim-${suffix()}`, headers: new Headers({ "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/130" }),
    requestMethod: "POST", ip: "203.0.113.9", responseHeaders: new Headers(),
  });
}

async function user(name, email = `${suffix()}@example.test`, data = {}) {
  const created = await prisma.user.create({ data: { email, username: `sc_${suffix().slice(0, 20)}`, name, ...data } });
  createdUserIds.push(created.id);
  return created;
}

// A workspace with a verified domain, a saved connection and a token.
async function setup() {
  const domain = `a${suffix().slice(0, 14)}.test`;
  domains.push(domain);
  const owner = await user("Olu Owner", `olu@${domain}`);
  const ada = await user("Ada Lovelace", `ada@${domain}`);
  const ws = await api(owner.id).workspace.create({ name: "Acme Platform", slug: `scim-${suffix().slice(0, 20)}` });
  await api(owner.id).workspace.addMember({ workspaceId: ws.id, userId: ada.id, role: "MEMBER" });
  await prisma.workspaceDomain.create({ data: { workspaceId: ws.id, domain, token: suffix(), verifiedAt: new Date(), checkUntil: new Date() } });
  await prisma.ssoConnection.create({ data: { workspaceId: ws.id, issuer: "https://idp.example.test", clientId: "commons", clientSecretSealed: "v1:test" } });
  const { token, secret } = await api(owner.id).scim.createToken({ workspaceId: ws.id, name: "Okta" });
  const mail = (name) => `${name}@${domain}`;
  return { ws, owner, ada, domain, mail, token, secret, scim: caller(secret) };
}

const caller = (secret) => async (method, path, body, headers = {}) => {
  const response = await handleScim(new Request(`https://commons.test/api/scim/v2${path}`, {
    method,
    headers: { ...(secret ? { authorization: `Bearer ${secret}` } : {}), "user-agent": "Okta SCIM Client 1.0.0", "x-forwarded-for": "198.51.100.7", ...(body === undefined ? {} : { "content-type": "application/scim+json" }), ...headers },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  }));
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null };
};

const person = (userName, extra = {}) => ({ schemas: [USER], userName, name: { givenName: "Grace", familyName: "Hopper" }, emails: [{ primary: true, value: userName, type: "work" }], active: true, ...extra });
const patch = (...Operations) => ({ schemas: [PATCH], Operations });
const OKTA_OFF = patch({ op: "replace", value: { active: false } });
const OKTA_ON = patch({ op: "replace", value: { active: true } });
const where = (path, filter) => `${path}?filter=${encodeURIComponent(filter)}`;
const roleOf = async (ws, userId) => (await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: ws.id, userId } } }))?.role ?? null;
const auditOf = (ws, action) => prisma.auditEvent.findMany({ where: { workspaceId: ws.id, action }, orderBy: { createdAt: "asc" } });
const error = (response, status, scimType) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  assert.deepEqual(response.body.schemas, [ERROR]);
  assert.equal(response.body.status, String(status));
  assert.equal(response.body.scimType, scimType);
  assert.ok(response.body.detail.length > 10);
  assert.match(response.headers.get("content-type"), /^application\/scim\+json/);
};

const client = { userAgent: "", device: "Chrome on Windows", country: null };
async function session(userId, ssoWorkspaceId = null) {
  const before = new Set((await prisma.userSession.findMany({ where: { userId }, select: { id: true } })).map((row) => row.id));
  await startSession(userId, client, "SIGNED_IN", ssoWorkspaceId ? "SSO" : "PASSWORD");
  const { id } = (await prisma.userSession.findMany({ where: { userId } })).find((row) => !before.has(row.id));
  if (ssoWorkspaceId) await prisma.userSession.update({ where: { id }, data: { ssoWorkspaceId } });
  return id;
}
const alive = async (userId, id) => (await liveSessionIds(userId, [id])).has(id) && !(await prisma.userSession.findUnique({ where: { id } })).endedAt;

after(async () => {
  setLiveDriverForTests(undefined);
  setRateLimitStore(null);
  await prisma.workspace.deleteMany({ where: { ownerId: { in: createdUserIds } } });
  await prisma.user.deleteMany({ where: { OR: domains.map((domain) => ({ email: { endsWith: `@${domain}` } })) } });
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

test("only the owner makes SCIM tokens, once the domain and the connection exist, at most three (FR-64)", async () => {
  const s = await setup();
  const input = { workspaceId: s.ws.id, name: "Entra" };
  await prisma.workspaceMember.updateMany({ where: { workspaceId: s.ws.id, userId: s.ada.id }, data: { role: "ADMIN" } });
  const stranger = await user("Stranger");
  for (const who of [s.ada, stranger]) {
    await assert.rejects(api(who.id).scim.get({ workspaceId: s.ws.id }), { code: "FORBIDDEN" });
    await assert.rejects(api(who.id).scim.createToken(input), { code: "FORBIDDEN" });
    await assert.rejects(api(who.id).scim.revokeToken({ workspaceId: s.ws.id, tokenId: s.token.id }), { code: "FORBIDDEN" });
  }

  assert.match(s.secret, /^cmns_scim_[A-Za-z0-9_-]{12}_[A-Za-z0-9_-]{43}$/);
  const row = await prisma.apiToken.findUniqueOrThrow({ where: { id: s.token.id } });
  assert.ok(!JSON.stringify(row).includes(s.secret.slice(-43)));
  const view = await api(s.owner.id).scim.get({ workspaceId: s.ws.id });
  assert.deepEqual([view.baseUrl, view.requirementsMet, view.missing, view.tokens.map((token) => token.name)], [BASE, true, [], ["Okta"]]);
  assert.ok(!JSON.stringify(view).includes(s.secret.slice(-43)));

  await api(s.owner.id).scim.createToken(input);
  const results = await Promise.allSettled([1, 2].map(() => api(s.owner.id).scim.createToken(input)));
  assert.deepEqual(results.map((result) => result.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(results.find((result) => result.status === "rejected").reason.code, "CONFLICT");

  // Revoking stops the next call and frees a place.
  assert.equal((await s.scim("GET", "/Users")).status, 200);
  assert.ok((await prisma.apiToken.findUniqueOrThrow({ where: { id: s.token.id } })).lastUsedAt);
  sent.length = 0;
  await api(s.owner.id).scim.revokeToken({ workspaceId: s.ws.id, tokenId: s.token.id });
  assert.ok((await s.scim("GET", "/Users")).status === 401);
  await assert.rejects(api(s.owner.id).scim.revokeToken({ workspaceId: s.ws.id, tokenId: s.token.id }), { code: "NOT_FOUND" });
  assert.equal((await api(s.owner.id).scim.get({ workspaceId: s.ws.id })).tokens.length, 2);

  // Another workspace's owner can't touch this one's.
  const other = await setup();
  await assert.rejects(api(other.owner.id).scim.revokeToken({ workspaceId: other.ws.id, tokenId: results.find((result) => result.status === "fulfilled").value.token.id }), { code: "NOT_FOUND" });

  const events = (await auditOf(s.ws, "SCIM_TOKEN_CREATED")).concat(await auditOf(s.ws, "SCIM_TOKEN_REVOKED"));
  assert.deepEqual(events.map((event) => [event.action, event.targetLabel, event.actorUserId, event.ip]), [
    ["SCIM_TOKEN_CREATED", "Okta", s.owner.id, "203.0.113.9"], ["SCIM_TOKEN_CREATED", "Entra", s.owner.id, "203.0.113.9"], ["SCIM_TOKEN_CREATED", "Entra", s.owner.id, "203.0.113.9"],
    ["SCIM_TOKEN_REVOKED", "Okta", s.owner.id, "203.0.113.9"],
  ]);

  await prisma.ssoConnection.delete({ where: { workspaceId: s.ws.id } });
  await prisma.workspaceDomain.updateMany({ where: { workspaceId: s.ws.id }, data: { verifiedAt: null } });
  assert.deepEqual((await api(s.owner.id).scim.get({ workspaceId: s.ws.id })).missing, ["domain", "connection"]);
  await assert.rejects(api(s.owner.id).scim.createToken(input), { code: "PRECONDITION_FAILED" });
});

test("only a SCIM token is accepted, 300 requests a minute, and errors use the SCIM schema (FR-69)", async () => {
  const s = await setup();
  const { accessToken } = await startSession(s.owner.id, client, "SIGNED_IN");
  for (const secret of [null, "nope", accessToken, `${s.secret.slice(0, -1)}${s.secret.endsWith("A") ? "B" : "A"}`, s.secret.replace("cmns_scim_", "cmns_ws_")]) {
    const response = await caller(secret)("GET", "/Users");
    error(response, 401, undefined);
    assert.equal(response.headers.get("www-authenticate"), "Bearer");
  }

  const seen = [];
  setRateLimitStore({ limit: async (options, key) => { seen.push([options.routeKey, options.limit, options.windowSeconds, key]); return { success: seen.length < 2 }; } });
  assert.equal((await s.scim("GET", "/Users")).status, 200);
  const limited = await s.scim("GET", "/Users");
  error(limited, 429, undefined);
  assert.equal(limited.headers.get("retry-after"), "60");
  assert.deepEqual(seen[0], ["scim", 300, 60, `key:${s.token.id}`]);
  setRateLimitStore(unlimited);

  error(await s.scim("POST", "/Users", "{oops"), 400, "invalidSyntax");
  error(await s.scim("POST", "/Users", "a=b", { "content-type": "application/x-www-form-urlencoded" }), 415, undefined);
  error(await s.scim("POST", "/Users", `"${"x".repeat(130 * 1024)}"`), 413, undefined);
  error(await s.scim("GET", "/Groups"), 404, undefined);
  error(await s.scim("GET", "/Me"), 501, undefined);
  error(await s.scim("DELETE", "/Users"), 405, undefined);
  error(await s.scim("POST", "/Schemas", {}), 405, undefined);
  error(await s.scim("GET", "/Users/nobody"), 404, undefined);
  // Plain JSON is accepted too.
  assert.equal((await s.scim("POST", "/Users", person(s.mail("json")), { "content-type": "application/json; charset=utf-8" })).status, 201);
});

test("discovery describes Users only (FR-65)", async () => {
  const s = await setup();
  const config = (await s.scim("GET", "/ServiceProviderConfig")).body;
  assert.deepEqual([config.patch, config.filter, config.bulk.supported, config.changePassword, config.sort, config.etag], [{ supported: true }, { supported: true, maxResults: 100 }, false, { supported: false }, { supported: false }, { supported: false }]);
  assert.equal(config.authenticationSchemes[0].type, "oauthbearertoken");
  const types = (await s.scim("GET", "/ResourceTypes")).body;
  assert.deepEqual([types.schemas, types.totalResults, types.Resources.map((entry) => entry.endpoint)], [[LIST], 1, ["/Users"]]);
  assert.equal((await s.scim("GET", "/ResourceTypes/User")).body.schema, USER);
  const schemas = (await s.scim("GET", "/Schemas")).body;
  assert.deepEqual(schemas.Resources.map((entry) => entry.id), [USER]);
  assert.equal((await s.scim("GET", `/Schemas/${USER}`)).body.name, "User");
  error(await s.scim("GET", "/Schemas/urn:ietf:params:scim:schemas:core:2.0:Group"), 404, undefined);
  error(await caller(null)("GET", "/ServiceProviderConfig"), 401, undefined);
});

test("users are listed, filtered, paged and read, and only this workspace's (FR-66)", async () => {
  const s = await setup();
  const contractor = await user("Con Tractor"); // a member at another domain
  await api(s.owner.id).workspace.addMember({ workspaceId: s.ws.id, userId: contractor.id, role: "MEMBER" });
  const guest = await user("Gus Guest", s.mail("gus"));
  await prisma.workspaceMember.create({ data: { workspaceId: s.ws.id, userId: guest.id, role: "GUEST" } });
  await user("Not A Member", s.mail("nobody"));
  const created = await s.scim("POST", "/Users", person(s.mail("grace"), { externalId: "00uGrace" }));

  const all = (await s.scim("GET", "/Users")).body;
  assert.deepEqual([all.schemas, all.totalResults, all.startIndex, all.itemsPerPage], [[LIST], 3, 1, 3]);
  assert.deepEqual(all.Resources.map((entry) => entry.userName).sort(), [s.mail("ada"), s.mail("grace"), s.mail("olu")]);

  const pages = [];
  for (const startIndex of [1, 2, 3, 4]) pages.push((await s.scim("GET", `/Users?startIndex=${startIndex}&count=1`)).body);
  assert.deepEqual(pages.map((page) => [page.totalResults, page.itemsPerPage]), [[3, 1], [3, 1], [3, 1], [3, 0]]);
  assert.equal(new Set(pages.flatMap((page) => page.Resources.map((entry) => entry.id))).size, 3);
  assert.deepEqual((await s.scim("GET", "/Users?startIndex=-4&count=0")).body, { schemas: [LIST], totalResults: 3, startIndex: 1, itemsPerPage: 0, Resources: [] });
  error(await s.scim("GET", "/Users?count=ten"), 400, "invalidValue");

  const names = async (filter) => (await s.scim("GET", where("/Users", filter))).body.Resources.map((entry) => entry.userName);
  assert.deepEqual(await names(`userName eq "${s.mail("ADA").toUpperCase()}"`), [s.mail("ada")]);
  assert.deepEqual(await names(`emails.value eq "${s.mail("grace")}"`), [s.mail("grace")]);
  assert.deepEqual(await names('externalId eq "00uGrace"'), [s.mail("grace")]);
  assert.deepEqual(await names('externalId eq "00ugrace"'), []);
  assert.deepEqual(await names(`externalId eq "00uGrace" and userName eq "${s.mail("ada")}"`), []);
  for (const hidden of [contractor.email, guest.email, s.mail("nobody")]) assert.deepEqual(await names(`userName eq "${hidden}"`), [], hidden);
  error(await s.scim("GET", where("/Users", 'userName sw "a"')), 400, "invalidFilter");

  const one = await s.scim("GET", `/Users/${created.body.id}`);
  assert.deepEqual(one.body, created.body);
  assert.deepEqual(one.body.name, { formatted: "Grace Hopper", givenName: "Grace", familyName: "Hopper" });
  assert.equal(one.body.meta.location, `${BASE}/Users/${one.body.id}`);
  const ada = (await s.scim("GET", `/Users/${s.ada.id}?excludedAttributes=meta,emails`)).body;
  assert.deepEqual(ada, { schemas: [USER], id: s.ada.id, userName: s.mail("ada"), name: { formatted: "Ada Lovelace" }, displayName: "Ada Lovelace", active: true });
  for (const hidden of [contractor.id, guest.id]) error(await s.scim("GET", `/Users/${hidden}`), 404, undefined);

  // Another workspace's token sees none of it, and changes none of it.
  const other = await setup();
  error(await other.scim("GET", `/Users/${created.body.id}`), 404, undefined);
  error(await other.scim("PATCH", `/Users/${s.ada.id}`, OKTA_OFF), 404, undefined);
  error(await other.scim("DELETE", `/Users/${s.ada.id}`), 404, undefined);
  error(await other.scim("POST", "/Users", person(s.mail("new"))), 400, "invalidValue");
  assert.equal(await roleOf(s.ws, s.ada.id), "MEMBER");
});

test("creating makes a managed account, or adds an existing one and tells them (FR-67)", async () => {
  const s = await setup();
  const response = await s.scim("POST", "/Users", person(s.mail("grace").toUpperCase(), { externalId: "e-1", password: "marker-Pa55word" }));
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("location"), response.body.meta.location);
  assert.deepEqual([response.body.userName, response.body.externalId, response.body.active], [s.mail("grace"), "e-1", true]);
  const grace = await prisma.user.findUniqueOrThrow({ where: { email: s.mail("grace") } });
  assert.deepEqual([grace.id, grace.name, grace.passwordHash, grace.managedByWorkspaceId], [response.body.id, "Grace Hopper", null, s.ws.id]);
  assert.equal(await roleOf(s.ws, grace.id), "MEMBER");
  assert.equal(await prisma.conversationMember.count({ where: { workspaceId: s.ws.id, userId: grace.id } }), 1);
  assert.equal(jobs.length, 0);
  assert.ok(published().includes("membership.added") && published().includes("audit.appended"));

  const activity = await prisma.activityEvent.findFirstOrThrow({ where: { workspaceId: s.ws.id, kind: "MEMBER_ADDED", subjectId: grace.id } });
  assert.deepEqual([activity.actorUserId, activity.actorLabel, activity.via, activity.viaRef], [null, "Commons", "SCIM", s.token.id]);
  const [event] = await auditOf(s.ws, "SCIM_USER_CREATED");
  assert.deepEqual([event.actorType, event.actorUserId, event.actorLabel, event.via, event.viaRef, event.viaLabel, event.targetId, event.ip], ["SCIM", null, "Okta", "SCIM", s.token.id, "Okta", grace.id, "198.51.100.7"]);

  error(await s.scim("POST", "/Users", person(s.mail("grace"))), 409, "uniqueness");
  error(await s.scim("POST", "/Users", person(s.mail("other"), { externalId: "e-1" })), 409, "uniqueness");
  error(await s.scim("POST", "/Users", person("someone@elsewhere.test")), 400, "invalidValue");
  error(await s.scim("POST", "/Users", person(`x@sub.${s.domain}`)), 400, "invalidValue");
  error(await s.scim("POST", "/Users", person(s.mail("off"), { active: false })), 400, "invalidValue");
  error(await s.scim("POST", "/Users", person("grace")), 400, "invalidValue");
  assert.equal(await prisma.user.count({ where: { email: { in: [s.mail("other"), s.mail("off"), "someone@elsewhere.test"] } } }), 0);

  // An existing account keeps its name, its password and its management.
  const linus = await user("Linus", s.mail("linus"), { passwordHash: "hash" });
  assert.equal((await s.scim("POST", "/Users", person(s.mail("linus")))).status, 201);
  const after = await prisma.user.findUniqueOrThrow({ where: { id: linus.id } });
  assert.deepEqual([after.name, after.passwordHash, after.managedByWorkspaceId, await roleOf(s.ws, linus.id)], ["Linus", "hash", null, "MEMBER"]);
  const notices = await planEnterpriseNotice(jobs.find((job) => job.payload.kind === "enterprise_notice").payload);
  assert.deepEqual(notices.map((notice) => [notice.type, notice.recipientUserId, notice.message]), [["WORKSPACE_ADDED", linus.id, "Added to Acme Platform by your organization."]]);

  // A member is linked with no second membership or notice; the owner keeps their role.
  jobs.length = 0;
  for (const member of [s.ada, s.owner]) assert.equal((await s.scim("POST", "/Users", person(member.email))).body.id, member.id);
  assert.deepEqual([await roleOf(s.ws, s.owner.id), jobs.length], ["OWNER", 0]);

  // A guest the organization names becomes a member and gives up their grants.
  const gus = await user("Gus", s.mail("gus"));
  await prisma.workspaceMember.create({ data: { workspaceId: s.ws.id, userId: gus.id, role: "GUEST", guestExpiresAt: new Date(Date.now() + 86_400_000) } });
  assert.equal((await s.scim("POST", "/Users", person(gus.email))).status, 201);
  const promoted = await prisma.workspaceMember.findUniqueOrThrow({ where: { workspaceId_userId: { workspaceId: s.ws.id, userId: gus.id } } });
  assert.deepEqual([promoted.role, promoted.guestExpiresAt], ["MEMBER", null]);

  // Two requests at once make one person.
  const twice = await Promise.all([1, 2].map(() => s.scim("POST", "/Users", person(s.mail("twin")))));
  assert.deepEqual(twice.map((result) => result.status).sort(), [201, 409]);

  // No password, token or secret was kept anywhere a person could read (NFR-3).
  const written = JSON.stringify([await prisma.auditEvent.findMany({ where: { workspaceId: s.ws.id } }), await prisma.activityEvent.findMany({ where: { workspaceId: s.ws.id } }), await prisma.scimIdentity.findMany({ where: { workspaceId: s.ws.id } }), sent]);
  assert.ok(!written.includes("marker-Pa55word") && !written.includes(s.secret.slice(-43)));
});

test("PUT replaces and PATCH changes the names, in Okta's and Entra ID's forms (FR-68)", async () => {
  const s = await setup();
  const { id } = (await s.scim("POST", "/Users", person(s.mail("grace"), { externalId: "e-1" }))).body;
  sent.length = 0;
  // Okta replaces with the whole resource, id and meta included.
  const put = await s.scim("PUT", `/Users/${id}`, { ...person(s.mail("grace")), id, externalId: "e-2", displayName: "Amazing Grace", meta: { resourceType: "User" }, groups: [] });
  assert.deepEqual([put.status, put.body.externalId, put.body.displayName, put.body.active], [200, "e-2", "Amazing Grace", true]);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id } })).name, "Amazing Grace");
  assert.ok(published().includes("profile.changed"));
  // Left out of a replace: cleared, and membership stays.
  const bare = await s.scim("PUT", `/Users/${id}`, { schemas: [USER], userName: s.mail("grace") });
  assert.deepEqual([bare.body.externalId, bare.body.name.givenName, bare.body.active], [undefined, undefined, true]);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id } })).name, "Amazing Grace");

  const entra = await s.scim("PATCH", `/Users/${id}`, patch(
    { op: "Add", path: "externalId", value: "e-3" }, { op: "Replace", path: "name.givenName", value: "Grace" }, { op: "Replace", path: "name.familyName", value: "Murray" },
    { op: "Replace", path: 'emails[type eq "work"].value', value: s.mail("grace") }, { op: "Replace", path: "title", value: "Admiral" },
  ));
  assert.deepEqual([entra.status, entra.body.externalId, entra.body.name.formatted], [200, "e-3", "Grace Murray"]);

  // Another person's own account keeps its name; the identity has the provider's.
  const ada = await s.scim("PATCH", `/Users/${s.ada.id}`, patch({ op: "replace", value: { displayName: "A. Lovelace" } }));
  assert.equal(ada.body.displayName, "A. Lovelace");
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: s.ada.id } })).name, "Ada Lovelace");

  error(await s.scim("PATCH", `/Users/${s.ada.id}`, patch({ op: "replace", path: "externalId", value: "e-3" })), 409, "uniqueness");
  error(await s.scim("PUT", `/Users/${id}`, person(s.mail("renamed"))), 400, "mutability");
  error(await s.scim("PATCH", `/Users/${id}`, patch({ op: "replace", path: "userName", value: s.mail("renamed") })), 400, "mutability");
  // Whole or not at all: the bad second operation undoes the first.
  error(await s.scim("PATCH", `/Users/${id}`, patch({ op: "replace", path: "displayName", value: "Half" }, { op: "remove" })), 400, "noTarget");
  assert.equal((await s.scim("GET", `/Users/${id}`)).body.displayName, "Grace Murray");

  // Every write leaves one admin event, one that changed nothing included.
  const before = (await auditOf(s.ws, "SCIM_USER_UPDATED")).length;
  await s.scim("PATCH", `/Users/${id}`, OKTA_ON);
  const events = await auditOf(s.ws, "SCIM_USER_UPDATED");
  assert.equal(events.length, before + 1);
  assert.deepEqual([events[0].details, events.at(-1).details], [{ changed: ["externalId", "displayName"] }, { changed: [] }]);
  assert.ok(events.every((event) => event.via === "SCIM" && event.viaRef === s.token.id));
});

test("deactivating a managed account removes it, ends every session and closes it; reactivating restores it (FR-68)", async () => {
  const s = await setup();
  const { id } = (await s.scim("POST", "/Users", person(s.mail("grace")))).body;
  const password = await session(id);
  const sso = await session(id, s.ws.id);
  sent.length = 0;
  const off = await s.scim("PATCH", `/Users/${id}`, OKTA_OFF);
  assert.deepEqual([off.status, off.body.active], [200, false]);
  assert.equal(await roleOf(s.ws, id), null);
  assert.deepEqual([await alive(id, password), await alive(id, sso)], [false, false]);
  assert.ok((await prisma.user.findUniqueOrThrow({ where: { id } })).closedAt);
  assert.ok(published().includes("membership.removed") && published().includes("session.changed"));
  assert.deepEqual(revoked, [id]);
  assert.equal((await auditOf(s.ws, "SCIM_USER_DEACTIVATED")).length, 1);
  assert.equal((await prisma.activityEvent.findFirstOrThrow({ where: { workspaceId: s.ws.id, kind: "MEMBER_REMOVED" } })).via, "SCIM");
  // Still found, so the provider can bring them back; repeating it is harmless.
  assert.equal((await s.scim("GET", where("/Users", `userName eq "${s.mail("grace")}"`))).body.Resources[0].active, false);
  assert.equal((await s.scim("PATCH", `/Users/${id}`, OKTA_OFF)).status, 200);
  assert.equal((await auditOf(s.ws, "SCIM_USER_DEACTIVATED")).length, 1);

  const on = await s.scim("PATCH", `/Users/${id}`, patch({ op: "Replace", path: "active", value: "True" }));
  assert.deepEqual([on.status, on.body.active, await roleOf(s.ws, id)], [200, true, "MEMBER"]);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id } })).closedAt, null);
  assert.equal((await auditOf(s.ws, "SCIM_USER_REACTIVATED")).length, 1);

  // In another workspace too, even as a guest: signed out, and kept open.
  const other = await setup();
  await prisma.workspaceMember.create({ data: { workspaceId: other.ws.id, userId: id, role: "GUEST" } });
  const again = await session(id);
  await s.scim("PATCH", `/Users/${id}`, OKTA_OFF);
  assert.equal(await alive(id, again), false);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id } })).closedAt, null);
});

test("deactivating someone's own account ends only this workspace's SSO sessions, and an admin comes back as a member (FR-68)", async () => {
  const s = await setup();
  await prisma.workspaceMember.updateMany({ where: { workspaceId: s.ws.id, userId: s.ada.id }, data: { role: "ADMIN" } });
  const own = await session(s.ada.id);
  const sso = await session(s.ada.id, s.ws.id);
  assert.equal((await s.scim("PUT", `/Users/${s.ada.id}`, person(s.mail("ada"), { active: false }))).body.active, false);
  assert.deepEqual([await alive(s.ada.id, own), await alive(s.ada.id, sso)], [true, false]);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: s.ada.id } })).closedAt, null);
  // One request can do both: names, and active.
  jobs.length = 0;
  const on = await s.scim("PATCH", `/Users/${s.ada.id}`, patch({ op: "replace", value: { active: true, displayName: "Ada" } }));
  assert.deepEqual([on.body.active, on.body.displayName, await roleOf(s.ws, s.ada.id), jobs.length], [true, "Ada", "MEMBER", 1]);

  // No way back in once the domain is no longer the workspace's.
  await s.scim("PATCH", `/Users/${s.ada.id}`, OKTA_OFF);
  await prisma.workspaceDomain.updateMany({ where: { workspaceId: s.ws.id }, data: { verifiedAt: null } });
  error(await s.scim("PATCH", `/Users/${s.ada.id}`, OKTA_ON), 400, "invalidValue");
  assert.equal(await roleOf(s.ws, s.ada.id), null);
});

test("the owner is never deactivated or deleted, and deleting forgets everyone else (FR-68, FR-69)", async () => {
  const s = await setup();
  error(await s.scim("PATCH", `/Users/${s.owner.id}`, OKTA_OFF), 403, "mutability");
  error(await s.scim("PUT", `/Users/${s.owner.id}`, person(s.mail("olu"), { active: false })), 403, "mutability");
  error(await s.scim("DELETE", `/Users/${s.owner.id}`), 403, "mutability");
  assert.equal(await roleOf(s.ws, s.owner.id), "OWNER");

  const { id } = (await s.scim("POST", "/Users", person(s.mail("grace"), { externalId: "e-1" }))).body;
  const gone = await s.scim("DELETE", `/Users/${id}`);
  assert.deepEqual([gone.status, gone.body], [204, null]);
  error(await s.scim("GET", `/Users/${id}`), 404, undefined);
  error(await s.scim("DELETE", `/Users/${id}`), 404, undefined);
  assert.equal(await prisma.scimIdentity.count({ where: { workspaceId: s.ws.id, userId: id } }), 0);
  assert.ok((await prisma.user.findUniqueOrThrow({ where: { id } })).closedAt);

  // The same person again: the same account, open.
  const back = await s.scim("POST", "/Users", person(s.mail("grace"), { externalId: "e-1" }));
  assert.deepEqual([back.status, back.body.id], [201, id]);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id } })).closedAt, null);

  // A member SCIM never touched can be deleted too, and one already inactive.
  assert.equal((await s.scim("DELETE", `/Users/${s.ada.id}`)).status, 204);
  assert.equal(await roleOf(s.ws, s.ada.id), null);
  await s.scim("PATCH", `/Users/${id}`, OKTA_OFF);
  assert.equal((await s.scim("DELETE", `/Users/${id}`)).status, 204);

  // An erased account's identity gives way to the new person.
  await prisma.user.update({ where: { id }, data: { erasedAt: new Date(), email: `erased-${suffix()}@example.test` } });
  createdUserIds.push(id);
  await prisma.scimIdentity.create({ data: { workspaceId: s.ws.id, userId: id, userName: s.mail("grace"), externalId: "e-1", active: false } });
  const fresh = await s.scim("POST", "/Users", person(s.mail("grace"), { externalId: "e-1" }));
  assert.equal(fresh.status, 201);
  assert.notEqual(fresh.body.id, id);
});
