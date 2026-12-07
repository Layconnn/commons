import { CodeChallengeMethod, OAuth2Client, decodeIdToken } from "arctic";

import { env } from "../env";

// Google and GitHub as identity providers (Google and GitHub sign-in TDD).
// Arctic's generic client does PKCE and the code exchange; this module knows
// each provider's endpoints and how to read who the person is. Only identity
// scopes are asked for (FR-2) and only a verified email is kept (FR-10).
// Provider tokens are used here and then dropped (NFR-2).

export type ProviderName = "google" | "github";
export const PROVIDERS: ProviderName[] = ["google", "github"];

export type ProviderIdentity = {
  provider: ProviderName;
  providerUserId: string;
  email: string;
  name: string | null;
  // GitHub's login, used to suggest a username (FR-4).
  login: string | null;
  photoUrl: string | null;
};

export type ProviderErrorCode = "cancelled" | "unverified_email" | "provider";

export class ProviderError extends Error {
  constructor(readonly code: ProviderErrorCode, message: string) {
    super(message);
  }
}

export const SCOPES: Record<ProviderName, string[]> = {
  google: ["openid", "email", "profile"],
  github: ["read:user", "user:email"],
};

// A provider that does not answer within this many ms counts as down (NFR-7).
export const PROVIDER_TIMEOUT_MS = 5000;

type Endpoints = { authorize: string; token: string; api: string; issuer: string[] };

function testIssuer(): string | null {
  const issuer = env.OAUTH_TEST_ISSUER;
  if (!issuer) return null;
  if (process.env.VERCEL_ENV === "production") throw new Error("OAUTH_TEST_ISSUER is not allowed in production.");
  return issuer.replace(/\/$/, "");
}

export function endpoints(name: ProviderName): Endpoints {
  const test = testIssuer();
  if (test) {
    const base = `${test}/${name}`;
    return { authorize: `${base}/authorize`, token: `${base}/token`, api: base, issuer: [base] };
  }
  return name === "google"
    ? {
        authorize: "https://accounts.google.com/o/oauth2/v2/auth",
        token: "https://oauth2.googleapis.com/token",
        api: "",
        issuer: ["https://accounts.google.com", "accounts.google.com"],
      }
    : { authorize: "https://github.com/login/oauth/authorize", token: "https://github.com/login/oauth/access_token", api: "https://api.github.com", issuer: [] };
}

function credentials(name: ProviderName): { clientId: string; clientSecret: string } | null {
  const clientId = name === "google" ? env.GOOGLE_CLIENT_ID : env.GITHUB_CLIENT_ID;
  const clientSecret = name === "google" ? env.GOOGLE_CLIENT_SECRET : env.GITHUB_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

// The providers whose keys are set in this environment (FR-1, FRD F9.5).
export function configuredProviders(): ProviderName[] {
  return PROVIDERS.filter((name) => credentials(name) !== null);
}

function client(name: ProviderName, redirectUri: string): OAuth2Client {
  const keys = credentials(name);
  if (!keys) throw new ProviderError("provider", `${name} sign-in is not set up.`);
  return new OAuth2Client(keys.clientId, keys.clientSecret, redirectUri);
}

export function redirectUri(origin: string, name: ProviderName): string {
  return `${origin.replace(/\/$/, "")}/api/auth/callback/${name}`;
}

export function authorizationUrl(name: ProviderName, flow: { state: string; codeVerifier: string; nonce: string; redirectUri: string }): URL {
  const url = client(name, flow.redirectUri).createAuthorizationURLWithPKCE(endpoints(name).authorize, flow.state, CodeChallengeMethod.S256, flow.codeVerifier, SCOPES[name]);
  if (name === "google") url.searchParams.set("nonce", flow.nonce);
  return url;
}

function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ProviderError("provider", "The provider did not answer in time.")), PROVIDER_TIMEOUT_MS);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

async function exchange(name: ProviderName, code: string, codeVerifier: string, redirect: string) {
  try {
    return await withTimeout(client(name, redirect).validateAuthorizationCode(endpoints(name).token, code, codeVerifier));
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new ProviderError("provider", "The provider refused the sign-in.");
  }
}

type GoogleClaims = { iss?: string; aud?: string | string[]; exp?: number; nonce?: string; sub?: string; email?: string; email_verified?: boolean; name?: string; picture?: string };

// Google: the ID token comes straight from the token endpoint over TLS, so its
// claims are checked rather than its signature (OIDC Core 3.1.3.7).
export function googleIdentity(claims: GoogleClaims, expected: { clientId: string; nonce: string; issuers: string[]; now?: number }): ProviderIdentity {
  const now = Math.floor((expected.now ?? Date.now()) / 1000);
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!claims.iss || !expected.issuers.includes(claims.iss)) throw new ProviderError("provider", "Unexpected token issuer.");
  if (!audience.includes(expected.clientId)) throw new ProviderError("provider", "Unexpected token audience.");
  if (!claims.exp || claims.exp < now) throw new ProviderError("provider", "The token has expired.");
  if (!claims.nonce || claims.nonce !== expected.nonce) throw new ProviderError("provider", "The token does not match this sign-in.");
  if (!claims.sub) throw new ProviderError("provider", "The token has no subject.");
  if (!claims.email || claims.email_verified !== true) throw new ProviderError("unverified_email", "Google did not confirm this email.");
  return { provider: "google", providerUserId: claims.sub, email: claims.email.toLowerCase(), name: claims.name ?? null, login: null, photoUrl: claims.picture ?? null };
}

type GitHubUser = { id?: number; login?: string; name?: string | null; avatar_url?: string | null };
type GitHubEmail = { email: string; primary: boolean; verified: boolean };

// GitHub: the email that is both primary and verified, or none (FR-10).
export function githubIdentity(user: GitHubUser, emails: GitHubEmail[]): ProviderIdentity {
  if (typeof user.id !== "number") throw new ProviderError("provider", "GitHub did not say who you are.");
  const email = emails.find((entry) => entry.primary && entry.verified)?.email;
  if (!email) throw new ProviderError("unverified_email", "Your GitHub account has no verified primary email.");
  return { provider: "github", providerUserId: String(user.id), email: email.toLowerCase(), name: user.name ?? null, login: user.login ?? null, photoUrl: user.avatar_url ?? null };
}

async function githubGet<T>(path: string, accessToken: string): Promise<T> {
  const response = await withTimeout(
    fetch(`${endpoints("github").api}${path}`, {
      headers: { authorization: `Bearer ${accessToken}`, accept: "application/vnd.github+json", "user-agent": "Commons" },
    }),
  );
  if (!response.ok) throw new ProviderError("provider", `GitHub answered ${response.status}.`);
  return (await response.json()) as T;
}

// Who the person is, from the code the provider returned.
export async function fetchIdentity(name: ProviderName, flow: { code: string; codeVerifier: string; nonce: string; redirectUri: string }): Promise<ProviderIdentity> {
  const tokens = await exchange(name, flow.code, flow.codeVerifier, flow.redirectUri);
  if (name === "google") {
    let claims: GoogleClaims;
    try {
      claims = decodeIdToken(tokens.idToken()) as GoogleClaims;
    } catch {
      throw new ProviderError("provider", "Google returned no usable ID token.");
    }
    return googleIdentity(claims, { clientId: credentials("google")!.clientId, nonce: flow.nonce, issuers: endpoints("google").issuer });
  }
  const accessToken = tokens.accessToken();
  const [user, emails] = await Promise.all([githubGet<GitHubUser>("/user", accessToken), githubGet<GitHubEmail[]>("/user/emails", accessToken)]);
  return githubIdentity(user, emails);
}
