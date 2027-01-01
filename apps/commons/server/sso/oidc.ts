import { createHash } from "node:crypto";

import {
  ClientSecretBasic,
  ClientSecretPost,
  allowInsecureRequests,
  authorizationCodeGrant,
  buildAuthorizationUrl,
  calculatePKCECodeChallenge,
  customFetch,
  discovery,
  enableNonRepudiationChecks,
  fetchUserInfo,
  randomNonce,
  randomPKCECodeVerifier,
  randomState,
  type Configuration,
  type CustomFetch,
} from "openid-client";

import { OIDC_CONFIG_CACHE_MS, OIDC_DISCOVERY_MAX_BYTES, OIDC_TIMEOUT_MS } from "../../lib/enterprise/limits";
import type { SsoFailure } from "../../lib/enterprise/sso-messages";
import { NetError, checkPublicUrl, safeFetch } from "../enterprise/net";
import { unseal } from "../enterprise/seal";
import { AppError } from "../errors/app-error";

// OpenID Connect through openid-client (H7 TDD, Single sign-on; FRD FR-57,
// FR-59, FR-60, NFR-10, NFR-11): authorization code with PKCE, state and
// nonce. Every request, discovery, token, keys and userinfo, goes through
// safeFetch: https to public addresses only, no redirects, bounded time and
// size. The provider's tokens are read here and then dropped.

const SCOPE = "openid email profile";

// A reason a sign-in stopped. `detail` is the protocol error's own name for
// the admin event, never anything the provider wrote.
export class SsoError extends Error {
  constructor(readonly failure: SsoFailure, readonly detail: string | null = null) {
    super(failure);
  }
}

export type ConnectionSecrets = { issuer: string; clientId: string; clientSecretSealed: string };

const limits = { timeoutMs: OIDC_TIMEOUT_MS, maxBytes: OIDC_DISCOVERY_MAX_BYTES };
const guardedFetch: CustomFetch = (url, options) => safeFetch(url, { method: options.method, headers: options.headers, body: options.body as BodyInit | undefined }, limits);

const WELL_KNOWN = /\/\.well-known\/openid-configuration\/?$/;

// What people paste: the issuer, or its discovery document's address.
function issuerUrl(raw: string): URL {
  const checked = checkPublicUrl(raw.trim().replace(WELL_KNOWN, ""));
  if (!checked.ok) throw new AppError("BAD_REQUEST", checked.reason === "scheme" ? "The issuer URL must start with https://." : "Enter your identity provider's public issuer URL.");
  if (checked.url.search || checked.url.hash) throw new AppError("BAD_REQUEST", "Enter the issuer URL without anything after ? or #.");
  return checked.url;
}

function causes(error: unknown): unknown[] {
  const found: unknown[] = [];
  for (let current = error; current && found.length < 6; current = (current as { cause?: unknown }).cause) found.push(current);
  return found;
}

const netError = (error: unknown) => causes(error).find((item): item is NetError => item instanceof NetError);
// openid-client's and the OAuth error's short names only.
const detailOf = (error: unknown) => {
  const { code, error: oauth } = (error ?? {}) as { code?: unknown; error?: unknown };
  const name = typeof oauth === "string" ? oauth : typeof code === "string" ? code : null;
  return name && /^[\w.-]{1,60}$/.test(name) ? name : null;
};

// Loads the discovery document and builds a client for it.
async function discover(issuer: URL, clientId: string, clientSecret: string): Promise<Configuration> {
  const insecure = issuer.protocol === "http:";
  const config = await discovery(issuer, clientId, undefined, (as, client, body, headers) => {
    // client_secret_basic is the specification's default when none is listed.
    const post = as.token_endpoint_auth_methods_supported?.includes("client_secret_post");
    const authenticate = post ? ClientSecretPost(clientSecret) : ClientSecretBasic(clientSecret);
    return authenticate(as, client, body, headers);
  }, {
    [customFetch]: guardedFetch,
    timeout: OIDC_TIMEOUT_MS / 1000,
    // http only reaches here for the stand-in issuer (checkPublicUrl).
    execute: [enableNonRepudiationChecks, ...(insecure ? [allowInsecureRequests] : [])],
  });
  const metadata = config.serverMetadata();
  // openid-client lets Microsoft's shared endpoints name another issuer; a
  // connection must be one organization's own (FR-57).
  if (new URL(metadata.issuer).href !== issuer.href) throw new SsoError("provider", "issuer_mismatch");
  for (const endpoint of [metadata.authorization_endpoint, metadata.token_endpoint, metadata.jwks_uri]) {
    if (!endpoint || !checkPublicUrl(endpoint).ok) throw new SsoError("provider", "endpoint_refused");
  }
  return config;
}

// Save checks the connection: the document must load and name this issuer.
// Answers the issuer as the document spells it, which ID tokens repeat.
export async function checkIssuer(raw: string, clientId: string, clientSecret: string): Promise<string> {
  const given = issuerUrl(raw);
  // Providers differ on the trailing slash of an issuer with a path.
  const other = new URL(given);
  other.pathname = given.pathname.endsWith("/") ? given.pathname.replace(/\/+$/, "") : `${given.pathname}/`;
  let failure: unknown = null;
  for (const url of other.href === given.href ? [given] : [given, other]) {
    try {
      return (await discover(url, clientId, clientSecret)).serverMetadata().issuer;
    } catch (error) {
      failure ??= error;
      // Nothing there to ask twice.
      if (netError(error)) break;
    }
  }
  const net = netError(failure);
  if (net?.code === "refused_address" || net?.code === "invalid_url") throw new AppError("BAD_REQUEST", "Enter your identity provider's public issuer URL.");
  if (net) throw new AppError("BAD_REQUEST", "Commons couldn't reach this issuer. Check the URL and try again.");
  throw new AppError("BAD_REQUEST", "This doesn't look like an OpenID Connect issuer: its discovery document is missing or names another issuer.");
}

// Changes whenever the issuer, client id or secret does; holds no secret.
export function fingerprint(connection: ConnectionSecrets): string {
  return createHash("sha256").update(JSON.stringify([connection.issuer, connection.clientId, connection.clientSecretSealed])).digest("base64url");
}

const cache = new Map<string, { config: Configuration; until: number }>();
const CACHE_MAX = 200;

async function configFor(connection: ConnectionSecrets): Promise<Configuration> {
  const key = fingerprint(connection);
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.config;
  const config = await discover(issuerUrl(connection.issuer), connection.clientId, unseal(connection.clientSecretSealed, "sso-client-secret"));
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, { config, until: Date.now() + OIDC_CONFIG_CACHE_MS });
  return config;
}

function toSsoError(error: unknown, phase: "start" | "finish"): SsoError {
  if (error instanceof SsoError) return error;
  const net = netError(error);
  if (net) return new SsoError("unreachable", net.code);
  const detail = detailOf(error);
  if (detail === "OAUTH_TIMEOUT" || detail === "OAUTH_ABORT") return new SsoError("unreachable", detail);
  if (detail === "invalid_client" || detail === "unauthorized_client" || detail === "OAUTH_WWW_AUTHENTICATE_CHALLENGE") return new SsoError("client_rejected", detail);
  // An OAuth error answer, or a document that isn't one: the provider's side.
  const answered = typeof (error as { error?: unknown } | null)?.error === "string";
  return new SsoError(phase === "start" || answered ? "provider" : "invalid_token", detail);
}

export type FlowChecks = { codeVerifier: string; state: string; nonce: string; redirectUri: string };

export async function authorizationRequest(connection: ConnectionSecrets, redirectUri: string, loginHint?: string): Promise<{ url: string; checks: FlowChecks }> {
  try {
    const config = await configFor(connection);
    const checks = { codeVerifier: randomPKCECodeVerifier(), state: randomState(), nonce: randomNonce(), redirectUri };
    const url = buildAuthorizationUrl(config, {
      redirect_uri: redirectUri,
      scope: SCOPE,
      code_challenge: await calculatePKCECodeChallenge(checks.codeVerifier),
      code_challenge_method: "S256",
      state: checks.state,
      nonce: checks.nonce,
      ...(loginHint ? { login_hint: loginHint } : {}),
    });
    return { url: url.href, checks };
  } catch (error) {
    throw toSsoError(error, "start");
  }
}

export type SsoClaims = { issuer: string; subject: string; email: string; name: string | null };

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);

// Exchanges the code and validates the ID token: signature by the issuer's
// keys, iss, aud, exp, iat and nonce (FR-60). The email comes from the ID
// token, or userinfo when it has none.
export async function readIdentity(connection: ConnectionSecrets, params: URLSearchParams, checks: FlowChecks): Promise<SsoClaims> {
  let claims: Record<string, unknown>;
  try {
    const config = await configFor(connection);
    // The exact address registered at the provider, whatever host answered.
    const returned = new URL(checks.redirectUri);
    returned.search = params.toString();
    const tokens = await authorizationCodeGrant(config, returned, { pkceCodeVerifier: checks.codeVerifier, expectedState: checks.state, expectedNonce: checks.nonce, idTokenExpected: true });
    claims = { ...tokens.claims()! };
    if (!text(claims.email) && config.serverMetadata().userinfo_endpoint) {
      const info = await fetchUserInfo(config, tokens.access_token, String(claims.sub));
      claims = { ...info, ...claims, email: info.email, email_verified: info.email_verified };
    }
  } catch (error) {
    throw toSsoError(error, "finish");
  }
  const email = text(claims.email)?.toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+$/.test(email) || email.length > 320) throw new SsoError("no_email");
  if (claims.email_verified === false || claims.email_verified === "false") throw new SsoError("unverified_email");
  const name = text(claims.name) ?? text([claims.given_name, claims.family_name].map(text).filter(Boolean).join(" "));
  return { issuer: String(claims.iss), subject: String(claims.sub), email, name: name?.slice(0, 60) ?? null };
}
