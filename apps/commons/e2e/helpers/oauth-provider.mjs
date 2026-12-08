import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";

// A stand-in Google and GitHub for the browser tests (Google and GitHub
// sign-in FRD, NFR-8): OAuth 2.0 with PKCE, Google's ID token, and GitHub's
// /user and /user/emails. The app reaches it through OAUTH_TEST_ISSUER, which
// is refused in production. Tests choose who signs in next with POST /next.
//
//   node e2e/helpers/oauth-provider.mjs   (port OAUTH_STANDIN_PORT, default 3199)

const port = Number(process.env.OAUTH_STANDIN_PORT ?? 3199);
const issuer = `http://localhost:${port}`;
const clientIds = { google: process.env.GOOGLE_CLIENT_ID ?? "e2e-google", github: process.env.GITHUB_CLIENT_ID ?? "e2e-github" };

// Who approves next, per provider: { identity } or { error: "access_denied" }.
const next = { google: null, github: null };
// Issued codes: what the token call returns, checked against the verifier.
const codes = new Map();
const tokens = new Map();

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

server.listen(port, () => console.log(`Stand-in Google and GitHub on ${issuer}`));
