import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";

import createJiti from "jiti";

// Google and GitHub sign-in against a real database and Redis (Google and
// GitHub sign-in TDD, delivery plan PR 1). Google and GitHub are stood in for
// at the HTTP layer; the flow is driven as a browser would: start, then the
// callback with the state from the authorization URL.
const databaseUrl = process.env.DECISION_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_decision_test")) {
  throw new Error("Set DECISION_TEST_DATABASE_URL to an isolated database ending in _decision_test.");
}
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = databaseUrl;
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
process.env.GOOGLE_CLIENT_ID = "google-client";
process.env.GOOGLE_CLIENT_SECRET = "google-secret";
process.env.GITHUB_CLIENT_ID = "github-client";
process.env.GITHUB_CLIENT_SECRET = "github-secret";
const ISSUER = "http://stand-in.test";
process.env.OAUTH_TEST_ISSUER = ISSUER;
process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
delete process.env.VERCEL_ENV;

const jiti = createJiti(import.meta.url, { nativeModules: ["@prisma/client"] });
const { authRouter } = jiti("./routers/auth.router.ts");
const { securityRouter } = jiti("./routers/security.router.ts");
const { oauthService, reauthKey } = jiti("../services/oauth.service.ts");
const { clientOf } = jiti("../services/session.service.ts");
const { base32Decode, hotp, stepAt } = jiti("../services/totp.ts");
const { prisma } = jiti("../db/prisma.ts");
const { redis } = jiti("../cache/redis.ts");
const { setRateLimitStore } = jiti("../middleware/rateLimit.ts");
// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });

// The stand-in Google and GitHub: what the next sign-in returns.
const provider = { google: null, github: null, hang: false };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const base64url = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const idToken = (claims) => `${base64url({ alg: "RS256", typ: "JWT" })}.${base64url(claims)}.signature`;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith(ISSUER)) {
    if (provider.hang) return new Promise(() => {});
    if (url === `${ISSUER}/google/token`) return json({ access_token: "google-access-token", token_type: "Bearer", expires_in: 3600, id_token: idToken(provider.google) });
    if (url === `${ISSUER}/github/token`) return json({ access_token: "github-access-token", token_type: "bearer", scope: "read:user,user:email" });
    if (url === `${ISSUER}/github/user`) return json(provider.github.user);
    if (url === `${ISSUER}/github/user/emails`) return json(provider.github.emails);
    return json({ error: "not_found" }, 404);
  }
  return originalFetch(input, init);
};

const suffix = () => randomUUID().replaceAll("-", "").slice(0, 12);
const createdUserIds = [];
const headers = () => new Headers({ "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/131.0.0.0 Safari/537.36", "x-vercel-ip-country": "NG" });
const context = ({ user = null } = {}) => ({ user, requestId: `oauth-${suffix()}`, headers: headers(), requestMethod: "POST", ip: "10.0.0.7", responseHeaders: new Headers() });
const client = clientOf(headers());

const googleSays = (nonce, overrides = {}) => {
  provider.google = { iss: `${ISSUER}/google`, aud: "google-client", exp: Math.floor(Date.now() / 1000) + 300, nonce, sub: `g-${suffix()}`, email: `${suffix()}@example.test`, email_verified: true, name: "Maya Okafor", picture: "https://lh3.googleusercontent.com/a/x", ...overrides };
  return provider.google;
};
const githubSays = ({ id = Number.parseInt(suffix().slice(0, 8), 16), email = `${suffix()}@example.test`, emails } = {}) => {
  provider.github = { user: { id, login: "maya-o", name: "Maya", avatar_url: "https://avatars.githubusercontent.com/u/1" }, emails: emails ?? [{ email, primary: true, verified: true }] };
  return provider.github;
};

async function begin(name, { intent = "signin", user = null, next } = {}) {
  const caller = authRouter.createCaller(context({ user }));
  const { url } = await caller.providerStart({ provider: name, intent, ...(next ? { next } : {}) });
  const parsed = new URL(url);
  return { state: parsed.searchParams.get("state"), nonce: parsed.searchParams.get("nonce"), url: parsed };
}
const back = (name, state, { cookieState = state, code = "code-1", error = null } = {}) =>
  oauthService.callback({ provider: name, code, state, cookieState, error, client });

async function signUp() {
  const id = suffix();
  const email = `${id}@example.test`;
  await authRouter.createCaller(context()).register({ email, username: `oauth_${id}`, password: `pw-${id}-long` });
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  createdUserIds.push(user.id);
  return user;
}
const connect = (user, name, providerUserId, email = user.email) =>
  prisma.oAuthAccount.create({ data: { userId: user.id, provider: name === "google" ? "GOOGLE" : "GITHUB", providerUserId, email } });
const sessions = (userId) => prisma.userSession.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });

after(async () => {
  globalThis.fetch = originalFetch;
  for (const id of createdUserIds.reverse()) await prisma.user.deleteMany({ where: { id } });
  await prisma.$disconnect();
  redis.disconnect();
});

test("the authorization URL goes to the provider with identity scopes and this site's callback (FR-2)", async () => {
  const { url } = await begin("google");
  assert.equal(url.origin + url.pathname, `${ISSUER}/google/authorize`);
  assert.equal(url.searchParams.get("scope"), "openid email profile");
  assert.equal(url.searchParams.get("redirect_uri"), "http://localhost:3000/api/auth/callback/google");
});

test("a new identity with a free email waits for a username, and nothing is created yet (FR-3 begins)", async () => {
  const { state, nonce } = await begin("google", { next: "/join/abc" });
  const said = googleSays(nonce);
  const outcome = await back("google", state);
  assert.equal(outcome.kind, "pending");
  assert.equal(outcome.to, "/register/continue");
  const pending = await oauthService.pending(outcome.pendingId);
  assert.equal(pending.kind, "signup");
  assert.equal(pending.identity.email, said.email.toLowerCase());
  assert.equal(pending.next, "/join/abc");
  assert.equal(await prisma.user.count({ where: { email: said.email.toLowerCase() } }), 0);
  assert.equal(await prisma.oAuthAccount.count({ where: { providerUserId: said.sub } }), 0);
});

test("a connected identity signs in, and Sessions and the log say Google (FR-6, FR-22, FR-23)", async () => {
  const maya = await signUp();
  const sub = `g-${suffix()}`;
  await connect(maya, "google", sub);
  const { state, nonce } = await begin("google", { next: "/inbox" });
  googleSays(nonce, { sub, email: maya.email });
  const outcome = await back("google", state);
  assert.equal(outcome.kind, "signed-in");
  assert.equal(outcome.to, "/inbox");
  assert.ok(outcome.tokens.sessionToken);
  assert.equal((await sessions(maya.id)).at(-1).signInMethod, "GOOGLE");
  const event = await prisma.securityEvent.findFirst({ where: { userId: maya.id, kind: "SIGNED_IN" }, orderBy: { createdAt: "desc" } });
  assert.equal(event.method, "GOOGLE");
});

test("an email that already has an account is never linked by itself (FR-8)", async () => {
  const maya = await signUp();
  const before = (await sessions(maya.id)).length;
  const { state, nonce } = await begin("google");
  googleSays(nonce, { email: maya.email });
  const outcome = await back("google", state);
  assert.equal(outcome.kind, "pending");
  assert.equal(outcome.to, "/login/connect");
  const pending = await oauthService.pending(outcome.pendingId);
  assert.equal(pending.kind, "link");
  assert.equal(pending.userId, maya.id);
  assert.equal(await prisma.oAuthAccount.count({ where: { userId: maya.id } }), 0);
  assert.equal((await sessions(maya.id)).length, before);
});

test("two-step is asked after a provider sign-in, exactly as after a password (FR-7)", async () => {
  const maya = await signUp();
  const security = securityRouter.createCaller(context({ user: { id: maya.id } }));
  const { secret } = await security.beginTwoStep();
  await security.enableTwoStep({ code: hotp(base32Decode(secret), stepAt(Date.now())) });
  await prisma.user.update({ where: { id: maya.id }, data: { totpLastStep: stepAt(Date.now()) - 2 } });
  const sub = `g-${suffix()}`;
  await connect(maya, "google", sub);
  const before = (await sessions(maya.id)).length;

  const { state, nonce } = await begin("google");
  googleSays(nonce, { sub, email: maya.email });
  const outcome = await back("google", state);
  assert.equal(outcome.kind, "pending");
  assert.equal(outcome.to, "/login/continue");
  assert.equal((await sessions(maya.id)).length, before);

  await assert.rejects(oauthService.twoStep(outcome.pendingId, "000000", client));
  const { tokens } = await oauthService.twoStep(outcome.pendingId, hotp(base32Decode(secret), stepAt(Date.now())), client);
  assert.ok(tokens.sessionToken);
  assert.equal((await sessions(maya.id)).at(-1).signInMethod, "GOOGLE");
  // The step is used once.
  await assert.rejects(oauthService.pending(outcome.pendingId), (error) => error.code === "NOT_FOUND");
});

test("the state must belong to this browser and works once (FR-20, NFR-1)", async () => {
  const { state, nonce } = await begin("google");
  googleSays(nonce);
  assert.deepEqual(await back("google", state, { cookieState: "someone-else" }), { kind: "error", code: "expired", to: "/login" });
  assert.deepEqual(await back("google", state, { cookieState: null }), { kind: "error", code: "expired", to: "/login" });
  assert.equal((await back("google", state)).kind, "pending");
  assert.deepEqual(await back("google", state), { kind: "error", code: "expired", to: "/login" });
  // A flow started for Google cannot finish as GitHub.
  const other = await begin("google");
  assert.equal((await back("github", other.state)).code, "expired");
});

test("cancelling at the provider, or an error from it, creates nothing (FR-20)", async () => {
  const first = await begin("github");
  assert.deepEqual(await back("github", first.state, { code: null, error: "access_denied" }), { kind: "error", code: "cancelled", to: "/login" });
  const second = await begin("github");
  assert.equal((await back("github", second.state, { code: null, error: "server_error" })).code, "provider");
});

test("only verified provider emails are used (FR-10)", async () => {
  const google = await begin("google");
  googleSays(google.nonce, { email_verified: false });
  assert.equal((await back("google", google.state)).code, "unverified_email");
  const github = await begin("github");
  githubSays({ emails: [{ email: "maya@example.test", primary: true, verified: false }] });
  assert.equal((await back("github", github.state)).code, "unverified_email");
});

test("an identity is matched by the provider's id, not its email (FR-11)", async () => {
  const maya = await signUp();
  const id = Number.parseInt(suffix().slice(0, 8), 16);
  await connect(maya, "github", String(id), "old@example.test");
  const { state } = await begin("github");
  githubSays({ id, email: `${suffix()}@new.example.test` });
  const outcome = await back("github", state);
  assert.equal(outcome.kind, "signed-in");
  assert.equal((await sessions(maya.id)).at(-1).signInMethod, "GITHUB");
});

test("connecting: one identity, one account, one identity per provider (FR-12)", async () => {
  const maya = await signUp();
  const sam = await signUp();
  const id = Number.parseInt(suffix().slice(0, 8), 16);

  const mine = await begin("github", { intent: "connect", user: { id: maya.id, sessionId: "s-maya" } });
  githubSays({ id });
  assert.deepEqual(await back("github", mine.state), { kind: "done", to: "/settings/security?connected=github" });
  assert.equal(await prisma.oAuthAccount.count({ where: { userId: maya.id, provider: "GITHUB" } }), 1);
  const event = await prisma.securityEvent.findFirst({ where: { userId: maya.id, kind: "PROVIDER_CONNECTED" } });
  assert.equal(event.method, "GITHUB");

  const theirs = await begin("github", { intent: "connect", user: { id: sam.id, sessionId: "s-sam" } });
  githubSays({ id });
  assert.equal((await back("github", theirs.state)).code, "taken");
  assert.equal(await prisma.oAuthAccount.count({ where: { userId: sam.id } }), 0);

  const second = await begin("github", { intent: "connect", user: { id: maya.id, sessionId: "s-maya" } });
  githubSays();
  assert.equal((await back("github", second.state)).code, "taken");
});

test("connecting and confirming need a signed-in session", async () => {
  await assert.rejects(begin("google", { intent: "connect" }), (error) => error.code === "UNAUTHORIZED");
  await assert.rejects(begin("google", { intent: "reauth" }), (error) => error.code === "UNAUTHORIZED");
});

test("confirming it's you with a connected provider marks the session for 10 minutes (FR-18 begins)", async () => {
  const maya = await signUp();
  const sub = `g-${suffix()}`;
  await connect(maya, "google", sub);
  const sessionId = `s-${suffix()}`;
  const { state, nonce } = await begin("google", { intent: "reauth", user: { id: maya.id, sessionId }, next: "/settings/account/email" });
  googleSays(nonce, { sub, email: maya.email });
  assert.deepEqual(await back("google", state), { kind: "done", to: "/settings/account/email" });
  const ttl = await redis.ttl(reauthKey(sessionId));
  assert.ok(ttl > 0 && ttl <= 600);

  // Another person's Google account confirms nothing.
  const other = await begin("google", { intent: "reauth", user: { id: maya.id, sessionId: `s-${suffix()}` } });
  googleSays(other.nonce);
  assert.equal((await back("google", other.state)).code, "wrong_account");
});

test("only identity is stored: no provider tokens anywhere (NFR-2)", async () => {
  const maya = await signUp();
  const connectFlow = await begin("google", { intent: "connect", user: { id: maya.id, sessionId: "s-1" } });
  googleSays(connectFlow.nonce);
  await back("google", connectFlow.state);
  const row = await prisma.oAuthAccount.findFirstOrThrow({ where: { userId: maya.id } });
  assert.deepEqual(Object.keys(row).sort(), ["createdAt", "email", "id", "name", "provider", "providerUserId", "userId"]);

  const signUpFlow = await begin("github");
  githubSays();
  const outcome = await back("github", signUpFlow.state);
  const stored = await redis.get(`auth:oauth:pending:${outcome.pendingId}`);
  assert.ok(stored);
  assert.ok(!stored.includes("github-access-token") && !stored.includes("google-access-token"));
});

test("a provider that does not answer fails only that sign-in (NFR-7)", async () => {
  const { state } = await begin("github");
  provider.hang = true;
  try {
    assert.equal((await back("github", state)).code, "provider");
  } finally {
    provider.hang = false;
  }
});
