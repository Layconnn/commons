import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import test, { after, before, beforeEach } from "node:test";
import { fileURLToPath } from "node:url";

import createJiti from "jiti";

// Domains and single sign-on, row 9 (H7 TDD, test plan; FRD FR-56 to FR-63)
// against a real database and Redis, with the stand-in issuer of the browser
// tests (e2e/helpers/oauth-provider.mjs) as the identity provider and an
// injected DNS resolver. Nothing leaves this machine.
const databaseUrl = process.env.DECISION_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_decision_test")) {
  throw new Error("Set DECISION_TEST_DATABASE_URL to an isolated database ending in _decision_test.");
}
const port = await new Promise((resolve, reject) => {
  const probe = createServer().once("error", reject).listen(0, () => { const { port: free } = probe.address(); probe.close(() => resolve(free)); });
});
const STAND_IN = `http://localhost:${port}`;
const ISSUER = `${STAND_IN}/sso`;
const SECRET = "sso-stand-in-not-secret";
const CLIENT_ID = "commons-sso";
const ORIGIN = "http://localhost:3000";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = databaseUrl;
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
process.env.JWT_REFRESH_SECRET ??= "test-jwt-refresh-secret-123456789";
process.env.GOOGLE_CLIENT_ID = "google-client";
process.env.GOOGLE_CLIENT_SECRET = "google-secret";
process.env.GITHUB_CLIENT_ID = "github-client";
process.env.GITHUB_CLIENT_SECRET = "github-secret";
process.env.OAUTH_TEST_ISSUER = STAND_IN;
process.env.NEXT_PUBLIC_APP_URL = ORIGIN;
delete process.env.VERCEL_ENV;

const jiti = createJiti(import.meta.url, { nativeModules: ["@prisma/client"] });
const { appRouter } = jiti("./root.ts");
const { prisma } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
const { liveSessionIds } = jiti("../middleware/auth.ts");
const { setLiveDriverForTests } = jiti("../live/drivers.ts");
const { withLiveChanges } = jiti("../live/publish.ts");
const { clientOf } = jiti("../services/session.service.ts");
const { startSession } = jiti("../services/auth.service.ts");
const { oauthService } = jiti("../services/oauth.service.ts");
const { base32Decode, hotp, stepAt } = jiti("../services/totp.ts");
const { setTxtResolverForTests } = jiti("../sso/domains.ts");
const { domainSweep } = jiti("../sso/domain-sweep.ts");
const { finishFlow, startSignIn } = jiti("../sso/flow.ts");
const { GET: startRoute } = jiti("../../app/api/auth/sso/start/route.ts");
const { GET: callbackRoute } = jiti("../../app/api/auth/sso/callback/route.ts");

setRateLimitStore({ limit: async () => ({ success: true }) });
const { notificationQueue } = jiti("../queue/notification.queue.ts");
notificationQueue.add = async (_name, _payload, options) => ({ id: options?.jobId });

const sent = [];
setLiveDriverForTests({ name: "local", publish: async (batches) => { sent.push(...batches); }, revokeUser: async () => undefined, publishDoc: async () => undefined });
const published = () => sent.flatMap((batch) => batch.notices.map((notice) => ({ channel: batch.channel, ...notice })));

// The TXT records the world has; a name without any answers as DNS does.
const records = new Map();
setTxtResolverForTests(async (name) => {
  if (!records.has(name)) throw Object.assign(new Error("queryTxt ENOTFOUND"), { code: "ENOTFOUND" });
  return records.get(name);
});

let standIn;
before(async () => {
  standIn = spawn(process.execPath, [fileURLToPath(new URL("../../e2e/helpers/oauth-provider.mjs", import.meta.url))], { env: { ...process.env, OAUTH_STANDIN_PORT: String(port) }, stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((resolve) => standIn.stdout.once("data", resolve));
});
beforeEach(() => { sent.length = 0; });
after(async () => {
  standIn?.kill();
  setTxtResolverForTests(null);
  setLiveDriverForTests(undefined);
  await prisma.workspace.deleteMany({ where: { id: { in: createdWorkspaceIds } } });
  await prisma.user.deleteMany({ where: { OR: [{ id: { in: createdUserIds } }, { email: { endsWith: ".sso-test.example" } }] } });
  await prisma.$disconnect();
  await notificationQueue.close();
  redis.disconnect();
});

const suffix = () => randomUUID().replaceAll("-", "");
const createdUserIds = [];
const createdWorkspaceIds = [];
const userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const client = { ...clientOf(new Headers({ "user-agent": userAgent })), ip: "203.0.113.7" };

function context(userId, { pendingId } = {}) {
  return {
    user: userId ? { id: userId } : null, requestId: `sso-${suffix()}`,
    headers: new Headers({ "user-agent": userAgent, ...(pendingId ? { cookie: `oauth_pending=${pendingId}` } : {}) }),
    requestMethod: "POST", ip: "203.0.113.7", responseHeaders: new Headers(),
  };
}
const api = (userId, options) => appRouter.createCaller(context(userId, options));

async function user(name, domain = "elsewhere.example") {
  const id = suffix();
  const created = await prisma.user.create({ data: { email: `${id.slice(0, 16)}@${domain}`, username: `so_${id.slice(0, 20)}`, name } });
  createdUserIds.push(created.id);
  return created;
}

// A person with a password, through the real registration.
async function withPassword(name, domain) {
  const id = suffix().slice(0, 16);
  const email = `${id}@${domain}`;
  const password = `pw-${id}-long`;
  await api(null).auth.register({ email, username: `sp_${id}`, password });
  const created = await prisma.user.update({ where: { email }, data: { name } });
  createdUserIds.push(created.id);
  return { ...created, password };
}

async function setup() {
  const domain = `${suffix().slice(0, 12)}.sso-test.example`;
  const owner = await user("Olu Owner", domain);
  const ws = await api(owner.id).workspace.create({ name: "Acme Platform", slug: `so-${suffix().slice(0, 20)}` });
  createdWorkspaceIds.push(ws.id);
  return { workspaceId: ws.id, owner, domain };
}
const join = (s, person, role = "MEMBER") => prisma.workspaceMember.create({ data: { workspaceId: s.workspaceId, userId: person.id, role } });

async function verifyDomain(s, domain = s.domain) {
  const added = await api(s.owner.id).sso.addDomain({ workspaceId: s.workspaceId, domain });
  records.set(added.record.name, [added.record.value]);
  return api(s.owner.id).sso.checkDomain({ workspaceId: s.workspaceId, domainId: added.id });
}
const save = (s, overrides = {}) => api(s.owner.id).sso.saveConnection({ workspaceId: s.workspaceId, issuer: ISSUER, clientId: CLIENT_ID, clientSecret: SECRET, jitEnabled: true, ...overrides });
const get = (s) => api(s.owner.id).sso.get({ workspaceId: s.workspaceId });
const audits = (s, action) => prisma.auditEvent.findMany({ where: { workspaceId: s.workspaceId, ...(action ? { action } : {}) }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });

// What the identity provider answers next.
const providerSays = (body) => fetch(`${STAND_IN}/next`, { method: "POST", body: JSON.stringify({ provider: "sso", ...body }) });
const person = (email, overrides = {}) => ({ sub: `sub-${suffix()}`, email, email_verified: true, name: "Ada Lovelace", ...overrides });

// The browser's part: open the provider, come back with its parameters.
async function through(url) {
  const response = await fetch(url, { redirect: "manual" });
  const back = new URL(response.headers.get("location"));
  assert.equal(`${back.origin}${back.pathname}`, `${ORIGIN}/api/auth/sso/callback`);
  return back.searchParams;
}
async function signInWith(email, answer, next) {
  await providerSays(answer);
  const { url, state } = await startSignIn({ email, next, origin: ORIGIN });
  return withLiveChanges(async () => finishFlow({ params: await through(url), cookieState: state, client }));
}
async function runTest(s, answer) {
  await providerSays(answer);
  const { url } = await api(s.owner.id).sso.startTest({ workspaceId: s.workspaceId });
  const state = new URL(url).searchParams.get("state");
  return withLiveChanges(async () => finishFlow({ params: await through(url), cookieState: state, client }));
}

// Domain verified, connection tested by the owner and SSO on.
async function ready(overrides = {}) {
  const s = await setup();
  await verifyDomain(s);
  await save(s, overrides);
  const outcome = await runTest(s, { identity: person(s.owner.email) });
  assert.equal(outcome.kind, "tested");
  const view = await api(s.owner.id).sso.setEnabled({ workspaceId: s.workspaceId, enabled: true });
  assert.equal(view.enabled, true);
  return s;
}
const sessionsOf = (userId) => prisma.userSession.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });

test("only the owner sees or changes domains and single sign-on (Permissions)", async () => {
  const s = await setup();
  const [admin, member, guest, outsider] = await Promise.all(["Amy", "Mia", "Gus", "Out"].map((name) => user(name)));
  await join(s, admin, "ADMIN");
  await join(s, member);
  await join(s, guest, "GUEST");
  const ws = { workspaceId: s.workspaceId };
  for (const other of [admin, member, guest, outsider]) {
    const caller = api(other.id).sso;
    for (const call of [
      () => caller.get(ws), () => caller.addDomain({ ...ws, domain: s.domain }), () => caller.checkDomain({ ...ws, domainId: s.workspaceId }), () => caller.removeDomain({ ...ws, domainId: s.workspaceId }),
      () => caller.saveConnection({ ...ws, issuer: ISSUER, clientId: CLIENT_ID, clientSecret: SECRET, jitEnabled: true }), () => caller.removeConnection(ws), () => caller.startTest(ws),
      () => caller.setEnabled({ ...ws, enabled: true }), () => caller.setRequired({ ...ws, required: true }),
    ]) await assert.rejects(call(), { code: "FORBIDDEN" });
  }
  assert.equal((await audits(s)).length, 0);
});

test("a domain is added with a record, verified from DNS, and belongs to the first workspace to verify it (FR-56)", async () => {
  const s = await setup();
  const other = await setup();
  const ws = { workspaceId: s.workspaceId };
  const caller = api(s.owner.id).sso;
  await assert.rejects(caller.addDomain({ ...ws, domain: "gmail.com" }), { code: "BAD_REQUEST" });
  await assert.rejects(caller.addDomain({ ...ws, domain: "-acme.example" }), { code: "BAD_REQUEST" });

  const added = await caller.addDomain({ ...ws, domain: s.domain.toUpperCase() });
  assert.equal(added.domain, s.domain);
  assert.equal(added.record.name, `_commons-verify.${s.domain}`);
  assert.match(added.record.value, /^commons-verify=[\w-]{32}$/);
  assert.equal(added.verifiedAt, null);
  assert.ok(published().some((notice) => notice.k === "sso.changed" && notice.channel === `ws:${s.workspaceId}`));
  await assert.rejects(caller.addDomain({ ...ws, domain: s.domain }), { code: "CONFLICT" });

  // Missing, then wrong, then right (among other records).
  assert.equal((await caller.checkDomain({ ...ws, domainId: added.id })).verifiedAt, null);
  records.set(added.record.name, ["commons-verify=someone-else"]);
  const waiting = await caller.checkDomain({ ...ws, domainId: added.id });
  assert.deepEqual([waiting.verifiedAt, waiting.lastCheckedAt !== null], [null, true]);

  // Another workspace asks for it too, before anyone proved it.
  const rival = await api(other.owner.id).sso.addDomain({ workspaceId: other.workspaceId, domain: s.domain });
  records.set(added.record.name, ["v=spf1 -all", added.record.value, rival.record.value]);
  assert.ok((await caller.checkDomain({ ...ws, domainId: added.id })).verifiedAt);
  await assert.rejects(api(other.owner.id).sso.checkDomain({ workspaceId: other.workspaceId, domainId: rival.id }), { code: "CONFLICT", message: "This domain is verified by another workspace." });
  assert.equal((await get(other)).domains[0].verifiedElsewhere, true);
  await api(other.owner.id).sso.removeDomain({ workspaceId: other.workspaceId, domainId: rival.id });
  await assert.rejects(api(other.owner.id).sso.addDomain({ workspaceId: other.workspaceId, domain: s.domain }), { code: "CONFLICT", message: "This domain is verified by another workspace." });
  // Nobody reaches another workspace's domain.
  await assert.rejects(api(other.owner.id).sso.removeDomain({ workspaceId: other.workspaceId, domainId: added.id }), { code: "NOT_FOUND" });

  await caller.removeDomain({ ...ws, domainId: added.id });
  assert.deepEqual((await audits(s)).map((event) => [event.action, event.targetLabel, event.actorUserId]), ["DOMAIN_ADDED", "DOMAIN_VERIFIED", "DOMAIN_REMOVED"].map((action) => [action, s.domain, s.owner.id]));

  for (let index = 0; index < 10; index += 1) await caller.addDomain({ ...ws, domain: `d${index}.${s.domain}` });
  await assert.rejects(caller.addDomain({ ...ws, domain: `d10.${s.domain}` }), { code: "BAD_REQUEST" });
});

test("the sweep checks pending domains every 10 minutes until their week is over (FR-6, FR-56)", async () => {
  const s = await setup();
  const added = await api(s.owner.id).sso.addDomain({ workspaceId: s.workspaceId, domain: s.domain });
  const late = await api(s.owner.id).sso.addDomain({ workspaceId: s.workspaceId, domain: `late.${s.domain}` });
  await prisma.workspaceDomain.update({ where: { id: late.id }, data: { checkUntil: new Date(Date.now() - 1000) } });
  records.set(late.record.name, [late.record.value]);
  const row = (id) => prisma.workspaceDomain.findUniqueOrThrow({ where: { id } });
  const now = new Date();
  await domainSweep(now, Date.now() + 20_000);
  assert.equal((await row(added.id)).lastCheckedAt.getTime(), now.getTime());
  records.set(added.record.name, [added.record.value]);
  // Checked moments ago: not due yet.
  await domainSweep(new Date(now.getTime() + 60_000), Date.now() + 20_000);
  assert.equal((await row(added.id)).verifiedAt, null);
  await withLiveChanges(() => domainSweep(new Date(now.getTime() + 10 * 60_000), Date.now() + 20_000));
  assert.ok((await row(added.id)).verifiedAt);
  assert.equal((await row(late.id)).verifiedAt, null);
  assert.ok(published().some((notice) => notice.k === "sso.changed" && notice.w === s.workspaceId));
  assert.equal((await audits(s, "DOMAIN_VERIFIED"))[0].actorType, "SYSTEM");
  // Out of time with work left: the workflow calls again.
  await api(s.owner.id).sso.addDomain({ workspaceId: s.workspaceId, domain: `more.${s.domain}` });
  assert.equal((await domainSweep(new Date(), Date.now() - 1)).done, false);
});

test("a connection is saved only when its issuer answers, with the secret sealed and never returned (FR-5, FR-57)", async () => {
  const s = await setup();
  await assert.rejects(save(s, { issuer: `${STAND_IN}/nothing` }), { code: "BAD_REQUEST" });
  await assert.rejects(save(s, { issuer: "https://10.0.0.8" }), { code: "BAD_REQUEST" });
  await assert.rejects(save(s, { issuer: "http://idp.example.com" }), { code: "BAD_REQUEST" });
  await assert.rejects(save(s, { clientSecret: undefined }), { code: "BAD_REQUEST" });
  assert.equal(await prisma.ssoConnection.count({ where: { workspaceId: s.workspaceId } }), 0);

  const view = await save(s);
  assert.deepEqual([view.connection.issuer, view.connection.clientId, view.connection.jitEnabled, view.redirectUri, view.test], [ISSUER, CLIENT_ID, true, `${ORIGIN}/api/auth/sso/callback`, null]);
  assert.ok(!JSON.stringify(view).includes(SECRET));
  const stored = await prisma.ssoConnection.findUniqueOrThrow({ where: { workspaceId: s.workspaceId } });
  assert.match(stored.clientSecretSealed, /^v1:/);
  const [event] = await audits(s, "SSO_CONFIGURED");
  assert.ok(!JSON.stringify(event).includes(SECRET) && !JSON.stringify(event).includes(stored.clientSecretSealed));
  assert.equal(event.details.clientId, CLIENT_ID);
});

test("SSO turns on only after a passed test since the last change (FR-58)", async () => {
  const s = await setup();
  const ws = { workspaceId: s.workspaceId };
  const caller = api(s.owner.id).sso;
  await assert.rejects(caller.startTest(ws), { code: "BAD_REQUEST" });
  await save(s);
  await assert.rejects(caller.startTest(ws), { code: "BAD_REQUEST" }); // no verified domain
  await verifyDomain(s);
  await assert.rejects(caller.setEnabled({ ...ws, enabled: true }), { code: "BAD_REQUEST" });
  await assert.rejects(caller.setRequired({ ...ws, required: true }), { code: "BAD_REQUEST" });

  // An address elsewhere fails, and creates nobody.
  const stranger = person(`x@${suffix()}.example`);
  const failed = await runTest(s, { identity: stranger });
  assert.deepEqual([failed.kind, failed.failure, failed.test, failed.to], ["error", "wrong_domain", true, `/workspace/${s.workspaceId}/settings/sso`]);
  assert.equal((await get(s)).test, null);

  const tested = person(`tester@${s.domain}`);
  sent.length = 0;
  const passed = await runTest(s, { identity: tested });
  assert.deepEqual([passed.kind, passed.to], ["tested", `/workspace/${s.workspaceId}/settings/sso?test=passed`]);
  assert.ok(published().some((notice) => notice.k === "sso.changed"));
  assert.equal(await prisma.user.count({ where: { email: { in: [stranger.email, tested.email] } } }), 0);
  const view = await get(s);
  assert.deepEqual([view.test.email, view.test.testedBy.id, view.test.testedBy.label, view.enabled], [tested.email, s.owner.id, "Olu Owner", false]);

  assert.equal((await caller.setEnabled({ ...ws, enabled: true })).enabled, true);
  await caller.setRequired({ ...ws, required: true });
  // "Create accounts" alone keeps the test; the client id doesn't.
  assert.equal((await save(s, { clientSecret: undefined, jitEnabled: false })).enabled, true);
  const changed = await save(s, { clientSecret: undefined, clientId: "another-client" });
  assert.deepEqual([changed.test, changed.enabled, changed.required], [null, false, false]);
  assert.equal((await audits(s, "SSO_DISABLED")).length, 1);

  // A test that began before a change doesn't count for the new connection.
  await providerSays({ identity: tested });
  const { url } = await caller.startTest(ws);
  await save(s, { clientId: "third-client" });
  const late = await finishFlow({ params: await through(url), cookieState: new URL(url).searchParams.get("state"), client });
  assert.deepEqual([late.kind, late.failure], ["error", "changed"]);

  // A secret the provider refuses says so.
  await save(s, { clientSecret: "wrong" });
  assert.equal((await runTest(s, { identity: tested })).failure, "client_rejected");
});

test("lookup answers only whether SSO is on for the address (FR-59)", async () => {
  const s = await ready();
  const ask = (email) => api(null).sso.lookup({ email });
  assert.deepEqual(await ask(`anyone@${s.domain.toUpperCase()}`), { sso: true });
  assert.deepEqual(await ask(`anyone@sub.${s.domain}`), { sso: false });
  assert.deepEqual(await ask("anyone@elsewhere.example"), { sso: false });
  await api(s.owner.id).sso.setEnabled({ workspaceId: s.workspaceId, enabled: false });
  assert.deepEqual(await ask(`anyone@${s.domain}`), { sso: false });
  await assert.rejects(startSignIn({ email: `anyone@${s.domain}`, origin: ORIGIN }), { failure: "unavailable" });
});

test("a new person gets a managed account and a membership; the next time the identity signs them in (FR-61, FR-63)", async () => {
  const s = await ready();
  const ada = person(`ada@${s.domain}`);
  sent.length = 0;
  const first = await signInWith(ada.email, { identity: ada }, "/inbox");
  assert.deepEqual([first.kind, first.to], ["signed-in", "/inbox"]);
  const account = await prisma.user.findUniqueOrThrow({ where: { email: ada.email }, include: { memberships: true, ssoIdentities: true } });
  assert.deepEqual([account.name, account.passwordHash, account.managedByWorkspaceId], ["Ada Lovelace", null, s.workspaceId]);
  assert.match(account.username, /^ada_lovelace/);
  assert.deepEqual(account.memberships.map((row) => [row.workspaceId, row.role]), [[s.workspaceId, "MEMBER"]]);
  assert.deepEqual(account.ssoIdentities.map((row) => [row.issuer, row.subject]), [[ISSUER, ada.sub]]);
  assert.ok(published().some((notice) => notice.k === "membership.added" && notice.w === s.workspaceId));
  const general = await prisma.conversationMember.count({ where: { userId: account.id, conversation: { workspaceId: s.workspaceId } } });
  assert.ok(general >= 1);

  const again = await signInWith(ada.email, { identity: { ...ada, name: "Changed" } });
  assert.deepEqual([again.kind, again.to], ["signed-in", "/start"]);
  const sessions = await sessionsOf(account.id);
  assert.deepEqual(sessions.map((row) => [row.signInMethod, row.ssoWorkspaceId]), [["SSO", s.workspaceId], ["SSO", s.workspaceId]]);
  const log = await prisma.securityEvent.findMany({ where: { userId: account.id }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(log.map((row) => [row.kind, row.method]), [["ACCOUNT_CREATED", "SSO"], ["SIGNED_IN", "SSO"], ["SIGNED_IN", "SSO"]]);
  assert.equal((await audits(s, "SSO_SIGN_IN")).length, 2);
  assert.equal(await prisma.user.count({ where: { email: ada.email } }), 1);

  // Removed as a member, still in the provider: a member again.
  await api(s.owner.id).workspace.removeMember({ workspaceId: s.workspaceId, userId: account.id });
  assert.equal((await signInWith(ada.email, { identity: ada })).kind, "signed-in");
  assert.equal(await prisma.workspaceMember.count({ where: { workspaceId: s.workspaceId, userId: account.id, role: "MEMBER" } }), 1);

  // Deactivated by the organization's directory (SCIM, row 10): refused.
  await prisma.scimIdentity.create({ data: { workspaceId: s.workspaceId, userId: account.id, userName: ada.email, active: false } });
  assert.equal((await signInWith(ada.email, { identity: ada })).failure, "deactivated");
});

test("with Create accounts off a new person is refused; a guest always is (FR-61)", async () => {
  const s = await ready({ jitEnabled: false });
  const nobody = person(`new@${s.domain}`);
  const refused = await signInWith(nobody.email, { identity: nobody });
  assert.deepEqual([refused.kind, refused.failure, refused.message, refused.to], ["error", "not_invited", "Ask your admin to invite you.", "/login"]);
  assert.equal(await prisma.user.count({ where: { email: nobody.email } }), 0);

  const guest = await withPassword("Gus Guest", s.domain);
  await join(s, guest, "GUEST");
  const outcome = await signInWith(guest.email, { identity: person(guest.email) });
  assert.deepEqual([outcome.failure, outcome.message], ["guest", "You're a guest in Acme Platform; ask an admin to make you a member."]);
  assert.equal(await prisma.ssoIdentity.count({ where: { userId: guest.id } }), 0);
  assert.equal((await prisma.workspaceMember.findFirstOrThrow({ where: { userId: guest.id } })).role, "GUEST");
});

test("an existing account proves itself once, with its password and code, before SSO is connected (FR-61)", async () => {
  const s = await ready();
  const ben = await withPassword("Ben", s.domain);
  const identity = person(ben.email);
  const outcome = await signInWith(ben.email, { identity }, "/inbox");
  assert.deepEqual([outcome.kind, outcome.to], ["pending", "/login/connect"]);
  assert.equal(await prisma.ssoIdentity.count({ where: { userId: ben.id } }), 0);
  const browser = { pendingId: outcome.pendingId };
  const view = await api(null, browser).auth.providerPending();
  assert.deepEqual([view.kind, view.provider, view.workspaceName, view.email, view.linkWith], ["link", "sso", "Acme Platform", ben.email, { password: true, providers: [] }]);

  await assert.rejects(api(null, browser).auth.connectWithPassword({ password: "not-it-at-all" }), { code: "UNAUTHORIZED" });
  assert.equal(await prisma.ssoIdentity.count({ where: { userId: ben.id } }), 0);
  const done = await api(null, browser).auth.connectWithPassword({ password: ben.password });
  assert.deepEqual([done.success, done.next, done.connected], [true, "/inbox", "sso"]);
  assert.equal(await prisma.ssoIdentity.count({ where: { userId: ben.id, subject: identity.sub, workspaceId: s.workspaceId } }), 1);
  assert.equal(await prisma.workspaceMember.count({ where: { workspaceId: s.workspaceId, userId: ben.id, role: "MEMBER" } }), 1);
  assert.equal((await sessionsOf(ben.id)).at(-1).signInMethod, "SSO");
  assert.equal(await prisma.securityEvent.count({ where: { userId: ben.id, kind: "SSO_LINKED", method: "SSO" } }), 1);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: ben.id } })).managedByWorkspaceId, null);
  // Once only: the same step can't be replayed.
  await assert.rejects(api(null, browser).auth.connectWithPassword({ password: ben.password }), { code: "NOT_FOUND" });
  // From now on, straight in.
  assert.equal((await signInWith(ben.email, { identity })).kind, "signed-in");

  // With two-step on, the password alone links nothing.
  const cleo = await withPassword("Cleo", s.domain);
  const key = base32Decode((await api(cleo.id).security.beginTwoStep()).secret);
  await api(cleo.id).security.enableTwoStep({ code: hotp(key, stepAt(Date.now())) });
  // So the same code works again here.
  await prisma.user.update({ where: { id: cleo.id }, data: { totpLastStep: stepAt(Date.now()) - 2 } });
  const waiting = await signInWith(cleo.email, { identity: person(cleo.email) });
  const password = context(null, { pendingId: waiting.pendingId });
  assert.deepEqual(await appRouter.createCaller(password).auth.connectWithPassword({ password: cleo.password }), { success: false, twoStep: true });
  assert.equal(await prisma.ssoIdentity.count({ where: { userId: cleo.id } }), 0);
  const nextPending = /oauth_pending=([^;]+)/.exec(password.responseHeaders.get("set-cookie"))[1];
  const step = await api(null, { pendingId: nextPending }).auth.providerPending();
  assert.deepEqual([step.kind, step.provider], ["two-step", "sso"]);
  const finished = await api(null, { pendingId: nextPending }).auth.providerTwoStep({ code: hotp(key, stepAt(Date.now())) });
  assert.equal(finished.connected, "sso");
  assert.equal(await prisma.ssoIdentity.count({ where: { userId: cleo.id } }), 1);
});

// Google as the proof or as the sign-in, through the real callback.
async function google(identity, pendingId = null) {
  await fetch(`${STAND_IN}/next`, { method: "POST", body: JSON.stringify({ provider: "google", identity }) });
  const { url, state } = await oauthService.start({ provider: "google", intent: "signin", origin: ORIGIN });
  const response = await fetch(url, { redirect: "manual" });
  const back = new URL(response.headers.get("location"));
  return oauthService.callback({ provider: "google", code: back.searchParams.get("code"), state, cookieState: state, error: null, client, pendingId });
}

test("Google proves an account too, and an account this workspace created needs no proof (FR-61)", async () => {
  const s = await ready();
  const gia = await user("Gia", s.domain);
  const sub = `g-${suffix()}`;
  await prisma.oAuthAccount.create({ data: { userId: gia.id, provider: "GOOGLE", providerUserId: sub, email: gia.email } });
  const waiting = await signInWith(gia.email, { identity: person(gia.email) });
  assert.equal(waiting.kind, "pending");
  assert.deepEqual((await api(null, { pendingId: waiting.pendingId }).auth.providerPending()).linkWith, { password: false, providers: ["google"] });
  const proved = await google({ sub, email: gia.email }, waiting.pendingId);
  assert.deepEqual([proved.kind, proved.connected], ["signed-in", "sso"]);
  assert.equal((await sessionsOf(gia.id)).at(-1).signInMethod, "SSO");

  // Created by SCIM: no password, no provider, the workspace's own.
  const managed = await user("Mana Ged", s.domain);
  await prisma.user.update({ where: { id: managed.id }, data: { managedByWorkspaceId: s.workspaceId } });
  assert.equal((await signInWith(managed.email, { identity: person(managed.email) })).kind, "signed-in");
  // The same shape, but not this workspace's: never linked by email alone.
  const loose = await user("Lou Se", s.domain);
  assert.equal((await signInWith(loose.email, { identity: person(loose.email) })).failure, "no_proof");
  assert.equal(await prisma.ssoIdentity.count({ where: { userId: loose.id } }), 0);
});

test("the callback refuses what it can't verify, says why plainly and writes an admin event (FR-60)", async () => {
  const s = await ready();
  const email = `eve@${s.domain}`;
  const now = Math.floor(Date.now() / 1000);
  const cases = [
    ["invalid_token", { identity: person(email), badSignature: true }],
    ["invalid_token", { identity: person(email), claims: { nonce: "another" } }],
    ["invalid_token", { identity: person(email), claims: { aud: "another-client" } }],
    ["invalid_token", { identity: person(email), claims: { iss: "https://idp.example.com" } }],
    ["invalid_token", { identity: person(email), claims: { iat: now - 7200, exp: now - 3600 } }],
    ["unverified_email", { identity: person(email, { email_verified: false }) }],
    ["no_email", { identity: person(undefined) }],
    ["wrong_domain", { identity: person("eve@elsewhere.example") }],
    ["cancelled", { error: "access_denied" }],
    ["provider", { error: "server_error" }],
  ];
  for (const [failure, answer] of cases) {
    const outcome = await signInWith(email, answer);
    assert.deepEqual([outcome.kind, outcome.failure, outcome.to], ["error", failure, "/login"], JSON.stringify(answer));
    assert.ok(outcome.message);
  }
  const events = await audits(s, "SSO_SIGN_IN_FAILED");
  assert.deepEqual(events.map((event) => event.details.reason), cases.map(([failure]) => failure));
  assert.equal(events[0].actorUserId, null);
  assert.equal(await prisma.user.count({ where: { email } }), 0);

  // The email may come from userinfo.
  assert.equal((await signInWith(email, { identity: person(email), emailFromUserInfo: true })).kind, "signed-in");

  // A flow belongs to its browser and works once.
  await providerSays({ identity: person(email) });
  const { url, state } = await startSignIn({ email, origin: ORIGIN });
  const params = await through(url);
  assert.equal((await finishFlow({ params, cookieState: "another-browser", client })).failure, "expired");
  assert.equal((await finishFlow({ params, cookieState: null, client })).failure, "expired");
  const flow = JSON.parse(await redis.get(`auth:sso:flow:${state}`));
  assert.ok(!JSON.stringify(flow).includes(SECRET));
  assert.ok((await redis.ttl(`auth:sso:flow:${state}`)) <= 600);
  await finishFlow({ params, cookieState: state, client });
  assert.equal((await finishFlow({ params, cookieState: state, client })).failure, "expired");
});

test("the routes carry the flow: a state cookie out, session cookies back, never an open redirect (FR-59, FR-60)", async () => {
  const s = await ready();
  const ada = person(`route@${s.domain}`);
  const start = (query) => startRoute(new Request(`${ORIGIN}/api/auth/sso/start?${new URLSearchParams(query)}`, { headers: { "user-agent": userAgent } }));
  const none = await start({ email: "someone@elsewhere.example" });
  assert.deepEqual([none.status, none.headers.get("location")], [302, `${ORIGIN}/login?error=sso_unavailable`]);
  assert.equal((await start({ email: "nonsense" })).headers.get("location"), `${ORIGIN}/login?error=sso_unavailable`);

  await providerSays({ identity: ada });
  const out = await start({ email: ada.email, next: "//evil.example" });
  const target = new URL(out.headers.get("location"));
  assert.equal(`${target.origin}${target.pathname}`, `${ISSUER}/authorize`);
  assert.deepEqual(["scope", "code_challenge_method", "login_hint", "redirect_uri"].map((key) => target.searchParams.get(key)), ["openid email profile", "S256", ada.email, `${ORIGIN}/api/auth/sso/callback`]);
  const cookie = out.headers.get("set-cookie");
  assert.match(cookie, /^sso_flow=/);
  assert.match(cookie, /HttpOnly/i);
  const params = await through(target);
  const back = await callbackRoute(new Request(`${ORIGIN}/api/auth/sso/callback?${params}`, { headers: { "user-agent": userAgent, cookie: cookie.split(";")[0] } }));
  const body = await back.text();
  assert.match(back.headers.get("set-cookie"), /session_token=/);
  assert.match(body, /location\.replace\("\/start"\)/);
  assert.ok(!body.includes("evil.example"));

  await providerSays({ identity: { ...ada, email_verified: false } });
  const second = await start({ email: ada.email });
  const failed = await callbackRoute(new Request(`${ORIGIN}/api/auth/sso/callback?${await through(second.headers.get("location"))}`, { headers: { cookie: second.headers.get("set-cookie").split(";")[0] } }));
  assert.match(await failed.text(), /\/login\?error=sso_unverified_email/);
  assert.doesNotMatch(failed.headers.get("set-cookie"), /session_token=/);
});

test("Require SSO refuses other sign-ins for affected members, ends their sessions and spares the owner (FR-62)", async () => {
  const s = await ready();
  const ws = { workspaceId: s.workspaceId };
  const caller = api(s.owner.id).sso;
  const mia = await withPassword("Mia", s.domain);
  const far = await withPassword("Farah", "elsewhere.example");
  const outside = await withPassword("Otto", s.domain); // the domain, but no membership
  await join(s, mia);
  await join(s, far, "ADMIN");
  const googleSub = `g-${suffix()}`;
  await prisma.oAuthAccount.create({ data: { userId: mia.id, provider: "GOOGLE", providerUserId: googleSub, email: mia.email } });
  // The owner has a password too.
  await prisma.user.update({ where: { id: s.owner.id }, data: { passwordHash: (await prisma.user.findUniqueOrThrow({ where: { id: mia.id } })).passwordHash } });
  const ada = person(`ada@${s.domain}`);
  await signInWith(ada.email, { identity: ada });
  const adaId = (await prisma.user.findUniqueOrThrow({ where: { email: ada.email } })).id;
  await startSession(s.owner.id, client, "SIGNED_IN");
  const alive = async (userId) => {
    const rows = await sessionsOf(userId);
    const live = await liveSessionIds(userId, rows.map((row) => row.id));
    return rows.filter((row) => live.has(row.id)).map((row) => [row.signInMethod, row.endedAt]);
  };
  assert.equal((await alive(mia.id)).length, 1);
  assert.equal((await get(s)).affectedMembers, 2); // Mia and Ada; not the owner, Farah or Otto

  sent.length = 0;
  const view = await caller.setRequired({ ...ws, required: true });
  assert.equal(view.required, true);
  assert.deepEqual(await alive(mia.id), []);
  assert.ok((await sessionsOf(mia.id)).every((row) => row.endedAt));
  assert.deepEqual(await alive(adaId), [["SSO", null]]);
  assert.equal((await alive(far.id)).length, 1);
  assert.equal((await alive(s.owner.id)).length, 1);
  assert.ok(published().some((notice) => notice.k === "session.changed" && notice.u === mia.id));
  assert.ok(published().some((notice) => notice.k === "sso.changed" && notice.channel === `ws:${s.workspaceId}`));

  const message = `Acme Platform requires single sign-on for ${s.domain} addresses. Continue with SSO.`;
  const login = (who, password = who.password) => api(null).auth.login({ email: who.email, password });
  await assert.rejects(login(mia), { code: "FORBIDDEN", message });
  // A wrong password says nothing about SSO.
  await assert.rejects(login(mia, "wrong-password-1"), { code: "UNAUTHORIZED", message: "Invalid credentials." });
  const byGoogle = await google({ sub: googleSub, email: mia.email });
  assert.deepEqual([byGoogle.kind, byGoogle.code, byGoogle.message], ["error", "sso_required", message]);
  for (const who of [far, outside]) assert.equal((await login(who)).success, true);
  assert.equal((await login(s.owner, mia.password)).success, true);
  // "Add a password" is refused for an account without one.
  await redis.set("auth:reauth:sso-add-password", "1", "EX", 60);
  const adding = appRouter.createCaller({ ...context(adaId), user: { id: adaId, sessionId: "sso-add-password" } });
  await assert.rejects(adding.security.addPassword({ password: `pw-${suffix()}` }), { code: "FORBIDDEN", message });

  // Her first SSO sign-in still takes the password as the proof, and ends in an SSO session.
  const waiting = await signInWith(mia.email, { identity: person(mia.email) });
  assert.equal(waiting.kind, "pending");
  assert.equal((await api(null, { pendingId: waiting.pendingId }).auth.connectWithPassword({ password: mia.password })).connected, "sso");
  assert.deepEqual(await alive(mia.id), [["SSO", null]]);

  // Another verified domain applies at once.
  await verifyDomain(s, "second." + s.domain);
  const ned = await withPassword("Ned", `third.${s.domain}`);
  await join(s, ned);
  await verifyDomain(s, `third.${s.domain}`);
  assert.deepEqual(await alive(ned.id), []);

  await caller.setRequired({ ...ws, required: false });
  assert.equal((await login(mia)).success, true);
  assert.deepEqual((await audits(s, "SSO_ENFORCED")).map((event) => event.details.required), [true, false]);
});

test("requiring needs the owner's own test, and ends with the connection or the last domain (FR-62)", async () => {
  const s = await ready();
  const ws = { workspaceId: s.workspaceId };
  const caller = api(s.owner.id).sso;
  const other = await user("Someone Else", s.domain);
  await prisma.ssoConnection.update({ where: { workspaceId: s.workspaceId }, data: { testedById: other.id } });
  await assert.rejects(caller.setRequired({ ...ws, required: true }), { code: "BAD_REQUEST" });
  await prisma.ssoConnection.update({ where: { workspaceId: s.workspaceId }, data: { testedById: s.owner.id } });

  await caller.setRequired({ ...ws, required: true });
  const [domain] = (await get(s)).domains;
  await caller.removeDomain({ ...ws, domainId: domain.id });
  assert.deepEqual([(await get(s)).required, (await get(s)).enabled], [false, true]);

  await verifyDomain(s);
  await caller.setRequired({ ...ws, required: true });
  const removed = await caller.removeConnection(ws);
  assert.deepEqual([removed.connection, removed.enabled, removed.required], [null, false, false]);
  await assert.rejects(caller.removeConnection(ws), { code: "NOT_FOUND" });
  assert.equal((await audits(s, "SSO_DISABLED")).length, 1);

  // Nothing about single sign-on reaches the member-visible feed (FR-78).
  const kinds = new Set((await prisma.activityEvent.findMany({ where: { workspaceId: s.workspaceId }, select: { kind: true } })).map((row) => row.kind));
  assert.ok([...kinds].every((kind) => !/SSO|DOMAIN/.test(kind)));
});
