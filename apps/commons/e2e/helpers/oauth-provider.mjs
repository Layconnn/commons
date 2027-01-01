import { createHash, createSign, generateKeyPairSync, randomBytes } from "node:crypto";
import { createServer } from "node:http";

// A stand-in Google and GitHub for the browser tests (Google and GitHub
// sign-in FRD, NFR-8): OAuth 2.0 with PKCE, Google's ID token, and GitHub's
// /user and /user/emails. The app reaches it through OAUTH_TEST_ISSUER, which
// is refused in production. Tests choose who signs in next with POST /next.
//
// It is also a stand-in OpenID Connect issuer for single sign-on (H7 TDD,
// Single sign-on) at /sso: discovery, keys, authorize, token and userinfo,
// with an RS256 key made at start. /next with provider "sso" takes
// { identity: { sub, email, email_verified, name } } and, to break an answer
// on purpose, { claims } merged into the ID token, { badSignature: true } or
// { emailFromUserInfo: true }. Any client id works with the secret below.
//
//   node e2e/helpers/oauth-provider.mjs   (port OAUTH_STANDIN_PORT, default 3199)

const port = Number(process.env.OAUTH_STANDIN_PORT ?? 3199);
const issuer = `http://localhost:${port}`;
const clientIds = { google: process.env.GOOGLE_CLIENT_ID ?? "e2e-google", github: process.env.GITHUB_CLIENT_ID ?? "e2e-github" };

// Who approves next, per provider: { identity } or { error: "access_denied" }.
const next = { google: null, github: null, sso: null };
// Issued codes: what the token call returns, checked against the verifier.
const codes = new Map();
const tokens = new Map();

const SSO_ISSUER = `${issuer}/sso`;
const SSO_SECRET = "sso-stand-in-not-secret";
const sso = generateKeyPairSync("rsa", { modulusLength: 2048 });
const otherKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
const ssoJwk = { ...sso.publicKey.export({ format: "jwk" }), kid: "sso-1", use: "sig", alg: "RS256" };

const base64url = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");

function send(response, status, body, headers = {}) {
  response.writeHead(status, { "content-type": "application/json", ...headers });
  response.end(typeof body === "string" ? body : JSON.stringify(body));
}

async function readBody(request) {
  let raw = "";
  for await (const chunk of request) raw += chunk;
  return raw;
}

function signedToken(claims, key) {
  const input = `${base64url({ alg: "RS256", typ: "JWT", kid: "sso-1" })}.${base64url(claims)}`;
  return `${input}.${createSign("RSA-SHA256").update(input).sign(key).toString("base64url")}`;
}

// The client's credentials, in the body or as HTTP Basic.
function clientOf(request, form) {
  const basic = /^Basic (.+)$/i.exec(request.headers.authorization ?? "");
  if (!basic) return { id: form.get("client_id"), secret: form.get("client_secret") };
  const [id, secret] = Buffer.from(basic[1], "base64").toString("utf8").split(":").map((part) => decodeURIComponent(part.replaceAll("+", " ")));
  return { id, secret };
}

async function ssoRoutes(request, response, url, route) {
  if (request.method === "GET" && route === ".well-known/openid-configuration") {
    return send(response, 200, {
      issuer: SSO_ISSUER, authorization_endpoint: `${SSO_ISSUER}/authorize`, token_endpoint: `${SSO_ISSUER}/token`, jwks_uri: `${SSO_ISSUER}/jwks`, userinfo_endpoint: `${SSO_ISSUER}/userinfo`,
      response_types_supported: ["code"], subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"], code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"],
    });
  }
  if (request.method === "GET" && route === "jwks") return send(response, 200, { keys: [ssoJwk] });
  if (request.method === "GET" && route === "authorize") {
    const back = new URL(url.searchParams.get("redirect_uri"));
    back.searchParams.set("state", url.searchParams.get("state") ?? "");
    const chosen = next.sso;
    if (!chosen || chosen.error) back.searchParams.set("error", chosen?.error ?? "access_denied");
    else if (url.searchParams.get("code_challenge_method") !== "S256" || !url.searchParams.get("nonce")) back.searchParams.set("error", "invalid_request");
    else {
      const code = randomBytes(16).toString("hex");
      codes.set(code, { provider: "sso", chosen, clientId: url.searchParams.get("client_id"), challenge: url.searchParams.get("code_challenge"), nonce: url.searchParams.get("nonce"), redirectUri: url.searchParams.get("redirect_uri") });
      back.searchParams.set("code", code);
    }
    response.writeHead(302, { location: back.toString() });
    return response.end();
  }
  if (request.method === "POST" && route === "token") {
    const form = new URLSearchParams(await readBody(request));
    const client = clientOf(request, form);
    if (client.secret !== SSO_SECRET) return send(response, 401, { error: "invalid_client" });
    const issued = codes.get(form.get("code") ?? "");
    codes.delete(form.get("code") ?? "");
    const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
    if (issued?.provider !== "sso" || issued.clientId !== client.id || issued.redirectUri !== form.get("redirect_uri") || issued.challenge !== challenge) return send(response, 400, { error: "invalid_grant" });
    const { identity, claims, badSignature, emailFromUserInfo } = issued.chosen;
    const accessToken = randomBytes(16).toString("hex");
    tokens.set(accessToken, identity);
    const now = Math.floor(Date.now() / 1000);
    const payload = { iss: SSO_ISSUER, aud: client.id, exp: now + 300, iat: now, nonce: issued.nonce, ...(emailFromUserInfo ? { sub: identity.sub } : identity), ...claims };
    return send(response, 200, { access_token: accessToken, token_type: "Bearer", expires_in: 300, id_token: signedToken(payload, badSignature ? otherKey.privateKey : sso.privateKey) });
  }
  if (request.method === "GET" && route === "userinfo") {
    const identity = tokens.get((request.headers.authorization ?? "").replace(/^Bearer /i, ""));
    return identity ? send(response, 200, identity) : send(response, 401, { error: "invalid_token" });
  }
  return send(response, 404, { error: "not_found" });
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", issuer);
  const [, provider, ...rest] = url.pathname.split("/");
  const route = rest.join("/");

  if (request.method === "GET" && url.pathname === "/health") return send(response, 200, { ok: true });
  if (request.method === "POST" && url.pathname === "/next") {
    const body = JSON.parse(await readBody(request));
    next[body.provider] = body;
    return send(response, 200, { ok: true });
  }
  if (provider === "sso") return ssoRoutes(request, response, url, route);
  if (provider !== "google" && provider !== "github") return send(response, 404, { error: "not_found" });

  // The consent screen approves at once, as a person who approved before.
  if (request.method === "GET" && route === "authorize") {
    const back = new URL(url.searchParams.get("redirect_uri"));
    back.searchParams.set("state", url.searchParams.get("state") ?? "");
    const chosen = next[provider];
    if (!chosen || chosen.error) {
      back.searchParams.set("error", chosen?.error ?? "access_denied");
    } else if (url.searchParams.get("client_id") !== clientIds[provider] || url.searchParams.get("code_challenge_method") !== "S256") {
      back.searchParams.set("error", "invalid_request");
    } else {
      const code = randomBytes(16).toString("hex");
      codes.set(code, { provider, identity: chosen.identity, challenge: url.searchParams.get("code_challenge"), nonce: url.searchParams.get("nonce"), redirectUri: url.searchParams.get("redirect_uri") });
      back.searchParams.set("code", code);
    }
    response.writeHead(302, { location: back.toString() });
    return response.end();
  }

  if (request.method === "POST" && route === "token") {
    const form = new URLSearchParams(await readBody(request));
    const issued = codes.get(form.get("code") ?? "");
    codes.delete(form.get("code") ?? "");
    const verifier = form.get("code_verifier") ?? "";
    if (!issued || issued.provider !== provider || issued.redirectUri !== form.get("redirect_uri") || createHash("sha256").update(verifier).digest("base64url") !== issued.challenge) {
      return send(response, 400, { error: "invalid_grant" });
    }
    const accessToken = randomBytes(16).toString("hex");
    tokens.set(accessToken, issued.identity);
    if (provider === "github") return send(response, 200, { access_token: accessToken, token_type: "bearer", scope: "read:user,user:email" });
    const id = issued.identity;
    const claims = { iss: `${issuer}/google`, aud: clientIds.google, exp: Math.floor(Date.now() / 1000) + 300, iat: Math.floor(Date.now() / 1000), nonce: issued.nonce, sub: id.sub, email: id.email, email_verified: id.email_verified ?? true, name: id.name, picture: id.picture };
    return send(response, 200, { access_token: accessToken, token_type: "Bearer", expires_in: 3600, id_token: `${base64url({ alg: "RS256", typ: "JWT" })}.${base64url(claims)}.stand-in` });
  }

  if (request.method === "GET" && provider === "github" && (route === "user" || route === "user/emails")) {
    const identity = tokens.get((request.headers.authorization ?? "").replace(/^Bearer /i, ""));
    if (!identity) return send(response, 401, { message: "Bad credentials" });
    if (route === "user") return send(response, 200, { id: identity.id, login: identity.login, name: identity.name, avatar_url: identity.avatar_url ?? null });
    return send(response, 200, identity.emails);
  }

  return send(response, 404, { error: "not_found" });
});

server.listen(port, () => console.log(`Stand-in Google, GitHub and OpenID Connect issuer on ${issuer}`));
