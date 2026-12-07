import assert from "node:assert/strict";
import test from "node:test";

import createJiti from "jiti";

// Google and GitHub as identity providers (Google and GitHub sign-in TDD):
// identity scopes and PKCE in the authorization URL (FR-2, NFR-1), only
// verified emails (FR-10), Google's ID token checks, and the stand-in
// provider refused in production.
process.env.NODE_ENV = "test";
process.env.DATABASE_URL ??= "postgresql://postgres:postgres@localhost:5432/my_platform_test";
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
process.env.GOOGLE_CLIENT_ID = "google-client";
process.env.GOOGLE_CLIENT_SECRET = "google-secret";
process.env.GITHUB_CLIENT_ID = "github-client";
process.env.GITHUB_CLIENT_SECRET = "github-secret";
delete process.env.OAUTH_TEST_ISSUER;

const jiti = createJiti(import.meta.url);
const providers = jiti("./providers.ts");

const flow = { state: "state-123", codeVerifier: "v".repeat(43), nonce: "nonce-456", redirectUri: "https://commons.test/api/auth/callback/google" };

test("authorization URLs ask for identity scopes only, with PKCE S256, state and Google's nonce", () => {
  const google = providers.authorizationUrl("google", flow);
  assert.equal(google.origin + google.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(google.searchParams.get("scope"), "openid email profile");
  assert.equal(google.searchParams.get("code_challenge_method"), "S256");
  assert.ok(google.searchParams.get("code_challenge"));
  assert.equal(google.searchParams.get("state"), "state-123");
  assert.equal(google.searchParams.get("nonce"), "nonce-456");
  assert.equal(google.searchParams.get("redirect_uri"), flow.redirectUri);

  const github = providers.authorizationUrl("github", { ...flow, redirectUri: "https://commons.test/api/auth/callback/github" });
  assert.equal(github.origin + github.pathname, "https://github.com/login/oauth/authorize");
  assert.equal(github.searchParams.get("scope"), "read:user user:email");
  assert.equal(github.searchParams.get("code_challenge_method"), "S256");
  assert.equal(github.searchParams.get("nonce"), null);
});

test("a provider shows only when both of its keys are set", () => {
  assert.deepEqual(providers.configuredProviders(), ["google", "github"]);
});

const claims = (overrides = {}) => ({
  iss: "https://accounts.google.com", aud: "google-client", exp: Math.floor(Date.now() / 1000) + 300, nonce: "nonce-456",
  sub: "google-1", email: "Maya@Example.com", email_verified: true, name: "Maya Okafor", picture: "https://lh3.googleusercontent.com/a/x", ...overrides,
});
const expected = { clientId: "google-client", nonce: "nonce-456", issuers: ["https://accounts.google.com", "accounts.google.com"] };

test("Google's ID token is checked for issuer, audience, expiry, nonce and a verified email", () => {
  assert.deepEqual(providers.googleIdentity(claims(), expected), {
    provider: "google", providerUserId: "google-1", email: "maya@example.com", name: "Maya Okafor", login: null, photoUrl: "https://lh3.googleusercontent.com/a/x",
  });
  const refused = (overrides, code) => assert.throws(() => providers.googleIdentity(claims(overrides), expected), (error) => error.code === code);
  refused({ iss: "https://evil.example" }, "provider");
  refused({ aud: "someone-else" }, "provider");
  refused({ exp: Math.floor(Date.now() / 1000) - 1 }, "provider");
  refused({ nonce: "other" }, "provider");
  refused({ email_verified: false }, "unverified_email");
  refused({ email: undefined }, "unverified_email");
});

test("GitHub's email is the primary verified one, or the sign-in stops", () => {
  const user = { id: 42, login: "maya-o", name: "Maya", avatar_url: "https://avatars.githubusercontent.com/u/42" };
  const identity = providers.githubIdentity(user, [
    { email: "old@example.com", primary: false, verified: true },
    { email: "Maya@Example.com", primary: true, verified: true },
  ]);
  assert.equal(identity.email, "maya@example.com");
  assert.equal(identity.providerUserId, "42");
  assert.equal(identity.login, "maya-o");
  assert.throws(() => providers.githubIdentity(user, [{ email: "maya@example.com", primary: true, verified: false }]), (error) => error.code === "unverified_email");
  assert.throws(() => providers.githubIdentity(user, []), (error) => error.code === "unverified_email");
});

test("the stand-in provider is refused in production", () => {
  process.env.OAUTH_TEST_ISSUER = "http://stand-in.test";
  const fresh = createJiti(import.meta.url, { moduleCache: false });
  const withIssuer = fresh("./providers.ts");
  assert.equal(withIssuer.endpoints("google").authorize, "http://stand-in.test/google/authorize");
  process.env.VERCEL_ENV = "production";
  try {
    assert.throws(() => withIssuer.endpoints("google"), /not allowed in production/);
  } finally {
    delete process.env.VERCEL_ENV;
    delete process.env.OAUTH_TEST_ISSUER;
  }
});
