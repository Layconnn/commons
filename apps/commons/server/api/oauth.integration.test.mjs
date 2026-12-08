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
const { createMemoryStorage, setStorageForTests } = jiti("../services/files/storage.ts");
const { accountService } = jiti("../services/account.service.ts");
// Limits are off here; rateLimit.integration.test.mjs covers the real ones.
setRateLimitStore({ limit: async () => ({ success: true }) });

// The stand-in Google and GitHub: what the next sign-in returns.
const provider = { google: null, github: null, hang: false };
// The provider photo hosts (FR-5): a small JPEG, or a failure.
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]);
const photos = { requested: [], fail: false };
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
  if (url.startsWith("https://avatars.githubusercontent.com/") || url.startsWith("https://lh3.googleusercontent.com/")) {
    photos.requested.push(url);
    return photos.fail ? new Response("nope", { status: 500 }) : new Response(JPEG, { status: 200, headers: { "content-type": "image/jpeg" } });
  }
  return originalFetch(input, init);
};

const suffix = () => randomUUID().replaceAll("-", "").slice(0, 12);
const createdUserIds = [];
const headers = () => new Headers({ "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/131.0.0.0 Safari/537.36", "x-vercel-ip-country": "NG" });
const context = ({ user = null, pendingId = null } = {}) => {
  const all = headers();
  if (pendingId) all.set("cookie", `oauth_pending=${pendingId}`);
  return { user, requestId: `oauth-${suffix()}`, headers: all, requestMethod: "POST", ip: "10.0.0.7", responseHeaders: new Headers() };
};
const client = clientOf(headers());

const googleSays = (nonce, overrides = {}) => {
  provider.google = { iss: `${ISSUER}/google`, aud: "google-client", exp: Math.floor(Date.now() / 1000) + 300, nonce, sub: `g-${suffix()}`, email: `${suffix()}@example.test`, email_verified: true, name: "Maya Okafor", picture: "https://lh3.googleusercontent.com/a/x", ...overrides };
  return provider.google;
};
const githubSays = ({ id = Number.parseInt(suffix().slice(0, 8), 16), email = `${suffix()}@example.test`, emails, login = "maya-o", avatar = "https://avatars.githubusercontent.com/u/1" } = {}) => {
  provider.github = { user: { id, login, name: "Maya", avatar_url: avatar }, emails: emails ?? [{ email, primary: true, verified: true }] };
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
  setStorageForTests(undefined);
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

// PR 2: Choose your username, then the account (FR-3, FR-4, FR-5, FR-19, FR-21).
async function waitingSignUp({ login = `m_${suffix()}`, next, avatar } = {}) {
  const { state } = await begin("github", next ? { next } : {});
  const said = githubSays({ login, ...(avatar === undefined ? {} : { avatar }) });
  const outcome = await back("github", state);
  assert.equal(outcome.kind, "pending");
  return { pendingId: outcome.pendingId, email: said.emails[0].email.toLowerCase(), login, providerUserId: String(said.user.id) };
}
const created = async (email) => {
  const user = await prisma.user.findUnique({ where: { email }, include: { oauthAccounts: true } });
  if (user) createdUserIds.push(user.id);
  return user;
};
const cleared = (cookies, name) => cookies.some((cookie) => cookie.startsWith(`${name}=;`) && /Max-Age=0/i.test(cookie));

test("Choose your username shows the email, a free suggestion and the photo, never a token (FR-3, FR-4, NFR-2)", async () => {
  const taken = await signUp();
  const waiting = await waitingSignUp({ login: taken.username });
  const view = await authRouter.createCaller(context({ pendingId: waiting.pendingId })).providerPending();
  assert.deepEqual(Object.keys(view).sort(), ["email", "kind", "photoUrl", "provider", "suggestedUsername"]);
  assert.equal(view.kind, "signup");
  assert.equal(view.provider, "github");
  assert.equal(view.email, waiting.email);
  assert.equal(view.suggestedUsername, `${taken.username}_2`);
  assert.equal(view.photoUrl, "https://avatars.githubusercontent.com/u/1");
  await assert.rejects(authRouter.createCaller(context()).providerPending(), (error) => error.code === "NOT_FOUND");
});

test("creating the account: that username, no password, this identity, a session, and back to next (FR-3, FR-19)", async () => {
  setStorageForTests(null);
  const waiting = await waitingSignUp({ next: "/join/tok_1" });
  const username = `new_${suffix()}`;
  const ctx = context({ pendingId: waiting.pendingId });
  const result = await authRouter.createCaller(ctx).completeProviderSignUp({ username: username.toUpperCase(), usePhoto: true });
  assert.equal(result.next, "/join/tok_1");
  assert.ok(result.csrfToken);
  const cookies = ctx.responseHeaders.getSetCookie();
  assert.ok(cookies.some((cookie) => cookie.startsWith("session_token=") && !cookie.startsWith("session_token=;")));
  assert.ok(cleared(cookies, "oauth_pending"));

  const user = await created(waiting.email);
  assert.equal(user.username, username);
  assert.equal(user.passwordHash, null);
  assert.equal(user.name, "Maya");
  assert.equal(user.avatarKey, null);
  assert.deepEqual(user.oauthAccounts.map((account) => [account.provider, account.providerUserId, account.email]), [["GITHUB", waiting.providerUserId, waiting.email]]);
  assert.equal((await sessions(user.id)).at(-1).signInMethod, "GITHUB");
  const event = await prisma.securityEvent.findFirst({ where: { userId: user.id, kind: "ACCOUNT_CREATED" } });
  assert.equal(event.method, "GITHUB");
  // Used once.
  await assert.rejects(authRouter.createCaller(context({ pendingId: waiting.pendingId })).completeProviderSignUp({ username: `x_${suffix()}`, usePhoto: false }), (error) => error.code === "NOT_FOUND");
});

test("the provider photo becomes the profile photo when ticked, and only then (FR-5)", async () => {
  const storage = createMemoryStorage();
  setStorageForTests(storage);
  try {
    photos.requested = [];
    const ticked = await waitingSignUp();
    await authRouter.createCaller(context({ pendingId: ticked.pendingId })).completeProviderSignUp({ username: `p_${suffix()}`, usePhoto: true });
    const withPhoto = await created(ticked.email);
    assert.ok(withPhoto.avatarKey.startsWith(`avatars/${withPhoto.id}/`) && withPhoto.avatarKey.endsWith(".jpg"), withPhoto.avatarKey);
    assert.deepEqual(storage.objects.get(withPhoto.avatarKey).body, JPEG);
    assert.deepEqual(photos.requested, ["https://avatars.githubusercontent.com/u/1?s=256"]);

    const unticked = await waitingSignUp();
    await authRouter.createCaller(context({ pendingId: unticked.pendingId })).completeProviderSignUp({ username: `p_${suffix()}`, usePhoto: false });
    assert.equal((await created(unticked.email)).avatarKey, null);
    assert.equal(photos.requested.length, 1);

    // A failed or foreign photo leaves initials; the account is still made.
    photos.fail = true;
    const failing = await waitingSignUp();
    await authRouter.createCaller(context({ pendingId: failing.pendingId })).completeProviderSignUp({ username: `p_${suffix()}`, usePhoto: true });
    assert.equal((await created(failing.email)).avatarKey, null);
    photos.fail = false;
    const foreign = await waitingSignUp({ avatar: "https://evil.example/me.jpg" });
    await authRouter.createCaller(context({ pendingId: foreign.pendingId })).completeProviderSignUp({ username: `p_${suffix()}`, usePhoto: true });
    assert.equal((await created(foreign.email)).avatarKey, null);
    assert.equal(photos.requested.length, 2);
  } finally {
    photos.fail = false;
    setStorageForTests(undefined);
  }
});

test("a username taken meanwhile is refused and the step stays; availability needs a waiting sign-up (FR-4)", async () => {
  setStorageForTests(null);
  const someone = await signUp();
  const waiting = await waitingSignUp();
  const caller = authRouter.createCaller(context({ pendingId: waiting.pendingId }));
  assert.deepEqual(await caller.providerUsernameAvailable({ username: someone.username }), { available: false, reason: "taken", username: someone.username });
  assert.equal((await caller.providerUsernameAvailable({ username: "a b" })).reason, "invalid");
  await assert.rejects(caller.completeProviderSignUp({ username: someone.username, usePhoto: false }), (error) => error.code === "CONFLICT");
  assert.equal(await created(waiting.email), null);
  await caller.completeProviderSignUp({ username: `ok_${suffix()}`, usePhoto: false });
  assert.ok(await created(waiting.email));
  await assert.rejects(authRouter.createCaller(context()).providerUsernameAvailable({ username: "anyone" }), (error) => error.code === "NOT_FOUND");
});

test("an email registered meanwhile ends the step; nothing is linked (FR-8, FR-20)", async () => {
  setStorageForTests(null);
  const waiting = await waitingSignUp();
  const id = suffix();
  await authRouter.createCaller(context()).register({ email: waiting.email, username: `race_${id}`, password: `pw-${id}-long` });
  const owner = await created(waiting.email);
  await assert.rejects(authRouter.createCaller(context({ pendingId: waiting.pendingId })).completeProviderSignUp({ username: `x_${suffix()}`, usePhoto: false }), (error) => error.code === "NOT_FOUND");
  assert.equal(owner.oauthAccounts.length, 0);
  assert.equal(await prisma.oAuthAccount.count({ where: { providerUserId: waiting.providerUserId } }), 0);
});

test("signing in with a connected identity reopens an account in its grace period (FR-21)", async () => {
  const maya = await signUp();
  const sub = `g-${suffix()}`;
  await connect(maya, "google", sub);
  await prisma.user.update({ where: { id: maya.id }, data: { closedAt: new Date(Date.now() - 86_400_000) } });
  const { state, nonce } = await begin("google");
  googleSays(nonce, { sub, email: maya.email });
  assert.equal((await back("google", state)).kind, "signed-in");
  assert.equal((await prisma.user.findUnique({ where: { id: maya.id } })).closedAt, null);
  assert.ok(await prisma.securityEvent.findFirst({ where: { userId: maya.id, kind: "ACCOUNT_RESTORED" } }));
});

// PR 3: You already have an account (F3, FR-8, FR-9, FR-12, FR-25).
async function waitingLink(owner, name = "google") {
  const { state, nonce } = await begin(name, { next: "/join/tok_9" });
  if (name === "google") googleSays(nonce, { sub: `g-${suffix()}`, email: owner.email });
  else githubSays({ email: owner.email });
  const outcome = await back(name, state);
  assert.equal(outcome.kind, "pending");
  assert.equal(outcome.to, "/login/connect");
  const pending = await oauthService.pending(outcome.pendingId);
  return { pendingId: outcome.pendingId, providerUserId: pending.identity.providerUserId };
}
const connections = (userId) => prisma.oAuthAccount.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });
const passwordOf = (user) => `pw-${user.username.slice("oauth_".length)}-long`;

test("You already have an account shows the email and the ways to prove it (F3)", async () => {
  const maya = await signUp();
  await connect(maya, "github", `gh-${suffix()}`);
  const waiting = await waitingLink(maya);
  const view = await authRouter.createCaller(context({ pendingId: waiting.pendingId })).providerPending();
  assert.deepEqual(view, { kind: "link", provider: "google", email: maya.email, linkWith: { password: true, providers: ["github"] }, next: "/join/tok_9" });
});

test("a wrong password connects nothing and is a failed sign-in; the right one connects and signs in (FR-9)", async () => {
  const maya = await signUp();
  const waiting = await waitingLink(maya);
  const caller = () => authRouter.createCaller(context({ pendingId: waiting.pendingId }));
  const before = (await sessions(maya.id)).length;

  await assert.rejects(caller().connectWithPassword({ password: "not-the-password" }), (error) => error.code === "UNAUTHORIZED");
  assert.equal((await connections(maya.id)).length, 0);
  assert.equal((await sessions(maya.id)).length, before);
  assert.ok(await prisma.securityEvent.findFirst({ where: { userId: maya.id, kind: "SIGN_IN_FAILED" } }));

  const ctx = context({ pendingId: waiting.pendingId });
  const result = await authRouter.createCaller(ctx).connectWithPassword({ password: passwordOf(maya) });
  assert.equal(result.success, true);
  assert.equal(result.next, "/join/tok_9");
  assert.equal(result.connected, "google");
  const cookies = ctx.responseHeaders.getSetCookie();
  assert.ok(cookies.some((cookie) => cookie.startsWith("session_token=") && !cookie.startsWith("session_token=;")));
  assert.ok(cleared(cookies, "oauth_pending"));
  assert.deepEqual((await connections(maya.id)).map((row) => [row.provider, row.providerUserId, row.email]), [["GOOGLE", waiting.providerUserId, maya.email]]);
  assert.equal((await sessions(maya.id)).at(-1).signInMethod, "PASSWORD");
  const event = await prisma.securityEvent.findFirst({ where: { userId: maya.id, kind: "PROVIDER_CONNECTED" } });
  assert.equal(event.method, "PASSWORD");
  // Used once; next time Google signs straight in.
  await assert.rejects(caller().connectWithPassword({ password: passwordOf(maya) }), (error) => error.code === "NOT_FOUND");
  const { state, nonce } = await begin("google");
  googleSays(nonce, { sub: waiting.providerUserId, email: maya.email });
  assert.equal((await back("google", state)).kind, "signed-in");
});

test("with two-step on, the code is asked after the password, then the provider is connected (FR-9)", async () => {
  const maya = await signUp();
  const security = securityRouter.createCaller(context({ user: { id: maya.id } }));
  const { secret } = await security.beginTwoStep();
  await security.enableTwoStep({ code: hotp(base32Decode(secret), stepAt(Date.now())) });
  await prisma.user.update({ where: { id: maya.id }, data: { totpLastStep: stepAt(Date.now()) - 2 } });
  const waiting = await waitingLink(maya, "github");

  const ctx = context({ pendingId: waiting.pendingId });
  assert.deepEqual(await authRouter.createCaller(ctx).connectWithPassword({ password: passwordOf(maya) }), { success: false, twoStep: true });
  const next = ctx.responseHeaders.getSetCookie().find((cookie) => cookie.startsWith("oauth_pending=")).split(";")[0].slice("oauth_pending=".length);
  assert.ok(next && next !== waiting.pendingId);
  assert.equal((await connections(maya.id)).length, 0);
  assert.equal((await authRouter.createCaller(context({ pendingId: next })).providerPending()).kind, "two-step");

  await assert.rejects(authRouter.createCaller(context({ pendingId: next })).providerTwoStep({ code: "000000" }));
  assert.equal((await connections(maya.id)).length, 0);
  const done = await authRouter.createCaller(context({ pendingId: next })).providerTwoStep({ code: hotp(base32Decode(secret), stepAt(Date.now())) });
  assert.equal(done.connected, "github");
  assert.equal(done.next, "/join/tok_9");
  assert.deepEqual((await connections(maya.id)).map((row) => row.provider), ["GITHUB"]);
  assert.equal((await sessions(maya.id)).at(-1).signInMethod, "PASSWORD");
});

test("signing in with another identity of the same account connects the waiting one (FR-9, F3.5)", async () => {
  const maya = await signUp();
  await prisma.user.update({ where: { id: maya.id }, data: { passwordHash: null } });
  const githubId = Number.parseInt(suffix().slice(0, 8), 16);
  await connect(maya, "github", String(githubId));
  const waiting = await waitingLink(maya, "google");
  const view = await authRouter.createCaller(context({ pendingId: waiting.pendingId })).providerPending();
  assert.deepEqual(view.linkWith, { password: false, providers: ["github"] });

  const { state } = await begin("github");
  githubSays({ id: githubId, email: maya.email });
  const outcome = await oauthService.callback({ provider: "github", code: "code-1", state, cookieState: state, error: null, client, pendingId: waiting.pendingId });
  assert.equal(outcome.kind, "signed-in");
  assert.equal(outcome.connected, "google");
  assert.equal(outcome.to, "/join/tok_9");
  assert.deepEqual((await connections(maya.id)).map((row) => row.provider).sort(), ["GITHUB", "GOOGLE"]);
  await assert.rejects(oauthService.pending(waiting.pendingId), (error) => error.code === "NOT_FOUND");
});

test("another account's identity never finishes someone else's waiting step (FR-8)", async () => {
  const maya = await signUp();
  const sam = await signUp();
  const samGithub = Number.parseInt(suffix().slice(0, 8), 16);
  await connect(sam, "github", String(samGithub));
  const waiting = await waitingLink(maya, "google");

  const { state } = await begin("github");
  githubSays({ id: samGithub, email: sam.email });
  const outcome = await oauthService.callback({ provider: "github", code: "code-1", state, cookieState: state, error: null, client, pendingId: waiting.pendingId });
  assert.equal(outcome.kind, "signed-in");
  assert.equal(outcome.connected, undefined);
  assert.equal((await connections(maya.id)).length, 0);
  assert.equal((await oauthService.pending(waiting.pendingId)).kind, "link");
});

test("an identity connected elsewhere meanwhile is refused and nothing changes (FR-12)", async () => {
  const maya = await signUp();
  const sam = await signUp();
  const waiting = await waitingLink(maya);
  await connect(sam, "google", waiting.providerUserId, sam.email);
  await assert.rejects(authRouter.createCaller(context({ pendingId: waiting.pendingId })).connectWithPassword({ password: passwordOf(maya) }), (error) => error.code === "CONFLICT");
  assert.equal((await connections(maya.id)).length, 0);
});

test("more than 10 passwords a minute from one address, or 20 starts, are limited (FR-25)", async () => {
  const counts = new Map();
  setRateLimitStore({ limit: async (options, identifier) => {
    const key = `${options.routeKey}:${identifier}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return { success: counts.get(key) <= options.limit };
  } });
  try {
    const maya = await signUp();
    const waiting = await waitingLink(maya);
    for (let i = 0; i < 10; i += 1) {
      await assert.rejects(authRouter.createCaller(context({ pendingId: waiting.pendingId })).connectWithPassword({ password: "wrong" }), (error) => error.code === "UNAUTHORIZED");
    }
    await assert.rejects(authRouter.createCaller(context({ pendingId: waiting.pendingId })).connectWithPassword({ password: passwordOf(maya) }), (error) => error.code === "TOO_MANY_REQUESTS");
    assert.equal((await connections(maya.id)).length, 0);
    const starts = counts.get("auth.providerStart:key:10.0.0.7") ?? 0;
    for (let i = starts; i < 20; i += 1) await begin("github");
    await assert.rejects(begin("github"), (error) => error.code === "TOO_MANY_REQUESTS");
  } finally {
    setRateLimitStore({ limit: async () => ({ success: true }) });
  }
});

// PR 4: Connected accounts in Settings (FR-13 to FR-18, FR-23).
async function providerOnly(name = "github") {
  const id = suffix();
  const user = await prisma.user.create({ data: { email: `only_${id}@example.test`, username: `only_${id}`, oauthAccounts: { create: { provider: name === "google" ? "GOOGLE" : "GITHUB", providerUserId: `p-${id}`, email: `only_${id}@example.test` } } } });
  createdUserIds.push(user.id);
  return user;
}
const asUser = (user, sessionId = `s-${suffix()}`) => ({ user: { id: user.id, sessionId }, sessionId });
const security = (user, sessionId) => securityRouter.createCaller(context({ user: { id: user.id, sessionId } }));

test("Settings lists each connection with its email and date, and whether there's a password (FR-13)", async () => {
  const maya = await signUp();
  await connect(maya, "github", `gh-${suffix()}`);
  const { sessionId } = asUser(maya);
  const list = await security(maya, sessionId).connections();
  assert.equal(list.hasPassword, true);
  assert.equal(list.confirmed, false);
  assert.deepEqual(list.connections.map((row) => [row.provider, row.email]), [["github", maya.email]]);
  assert.ok(list.connections[0].connectedAt instanceof Date);
  assert.equal((await authRouter.createCaller(context({ user: { id: maya.id } })).me()).hasPassword, true);
  const only = await providerOnly();
  assert.equal((await authRouter.createCaller(context({ user: { id: only.id } })).me()).hasPassword, false);
});

test("the last way in can't be disconnected; another can, and sessions stay (FR-15, FR-16, FR-23)", async () => {
  const only = await providerOnly("google");
  const sessionId = `s-${suffix()}`;
  await assert.rejects(security(only, sessionId).disconnectProvider({ provider: "google" }), (error) => error.code === "FORBIDDEN" && /Add a password or connect another account first/.test(error.message));
  assert.equal((await prisma.oAuthAccount.count({ where: { userId: only.id } })), 1);

  const maya = await signUp();
  await connect(maya, "google", `g-${suffix()}`);
  const before = (await sessions(maya.id)).length;
  assert.deepEqual(await security(maya, sessionId).disconnectProvider({ provider: "google" }), { provider: "google" });
  assert.equal(await prisma.oAuthAccount.count({ where: { userId: maya.id } }), 0);
  assert.equal((await sessions(maya.id)).filter((row) => !row.endedAt).length, before);
  const event = await prisma.securityEvent.findFirst({ where: { userId: maya.id, kind: "PROVIDER_DISCONNECTED" } });
  assert.equal(event.method, "GOOGLE");
  await assert.rejects(security(maya, sessionId).disconnectProvider({ provider: "google" }), (error) => error.code === "NOT_FOUND");
});

test("connecting from Settings returns to Connected accounts, and the log names the provider (FR-14, FR-23)", async () => {
  const maya = await signUp();
  const sessionId = `s-${suffix()}`;
  const { state } = await begin("github", { intent: "connect", user: { id: maya.id, sessionId } });
  githubSays({ email: maya.email });
  const outcome = await back("github", state);
  assert.deepEqual(outcome, { kind: "done", to: "/settings/security?connected=github" });
  const list = await security(maya, sessionId).connections();
  assert.deepEqual(list.connections.map((row) => row.provider), ["github"]);
  const event = await prisma.securityEvent.findFirst({ where: { userId: maya.id, kind: "PROVIDER_CONNECTED" } });
  assert.equal(event.method, "GITHUB");
});

test("adding a password needs a fresh confirmation, then email sign-in works (FR-17, FR-18)", async () => {
  const only = await providerOnly();
  const sessionId = `s-${suffix()}`;
  const password = `added-${suffix()}`;
  await assert.rejects(security(only, sessionId).addPassword({ password }), (error) => error.code === "FORBIDDEN");
  await redis.set(reauthKey(sessionId), "1", "EX", 600);
  assert.equal((await security(only, sessionId).connections()).confirmed, true);
  // Another session isn't confirmed by this one.
  await assert.rejects(security(only, `s-${suffix()}`).addPassword({ password }), (error) => error.code === "FORBIDDEN");
  assert.deepEqual(await security(only, sessionId).addPassword({ password }), { hasPassword: true });
  assert.ok(await prisma.securityEvent.findFirst({ where: { userId: only.id, kind: "PASSWORD_ADDED" } }));
  const result = await authRouter.createCaller(context()).login({ email: only.email, password });
  assert.equal(result.success, true);
  await assert.rejects(security(only, sessionId).addPassword({ password: `again-${suffix()}` }), (error) => error.code === "CONFLICT");
});

test("without a password, closing the account needs a provider confirmation instead (FR-18)", async () => {
  const only = await providerOnly();
  const sessionId = `s-${suffix()}`;
  await assert.rejects(security(only, sessionId).closeAccount({}), (error) => error.code === "FORBIDDEN" && /Confirm it's you first/.test(error.message));
  await redis.set(reauthKey(sessionId), "1", "EX", 600);
  await security(only, sessionId).closeAccount({});
  assert.ok((await prisma.user.findUnique({ where: { id: only.id } })).closedAt);

  // With a password, the password is still required.
  const maya = await signUp();
  const mayaSession = `s-${suffix()}`;
  await redis.set(reauthKey(mayaSession), "1", "EX", 600);
  await assert.rejects(security(maya, mayaSession).closeAccount({}), (error) => error.code === "FORBIDDEN" && /password/.test(error.message));
});

// PR 5: data export and erasure (FR-27).
test("a data export lists connected providers and their emails, never a token (FR-27)", async () => {
  const maya = await signUp();
  await connect(maya, "github", `gh-${suffix()}`);
  const data = await securityRouter.createCaller(context({ user: { id: maya.id, sessionId: `s-${suffix()}` } })).exportData();
  assert.equal(data.connectedAccounts.length, 1);
  assert.deepEqual(Object.keys(data.connectedAccounts[0]).sort(), ["connectedAt", "email", "provider"]);
  assert.equal(data.connectedAccounts[0].provider, "github");
  assert.equal(data.connectedAccounts[0].email, maya.email);
  assert.ok(!/token|providerUserId|gh-/.test(JSON.stringify(data.connectedAccounts)));
});

test("erasing an account deletes its connections, and the identity then signs up as new (FR-27, F9.7)", async () => {
  const maya = await signUp();
  const sub = `g-${suffix()}`;
  await connect(maya, "google", sub);
  await prisma.user.update({ where: { id: maya.id }, data: { closedAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) } });
  await accountService.eraseClosedAccounts({ storage: null, deadline: Date.now() + 30_000 });
  assert.ok((await prisma.user.findUnique({ where: { id: maya.id } })).erasedAt);
  assert.equal(await prisma.oAuthAccount.count({ where: { userId: maya.id } }), 0);

  const { state, nonce } = await begin("google");
  googleSays(nonce, { sub, email: `${suffix()}@example.test` });
  const outcome = await back("google", state);
  assert.equal(outcome.kind, "pending");
  assert.equal(outcome.to, "/register/continue");
});
