import { env } from "../env";
import { FLOW_TTL_SECONDS } from "../services/oauth.service";
import { serializeCookie } from "./cookies";

// Cookies for Google and GitHub sign-in (Google and GitHub sign-in TDD). Both
// are SameSite=Lax: the provider sends the person back with a top-level GET
// from its own site, and a Strict cookie would not come with it.

export const FLOW_COOKIE = "oauth_flow";
export const PENDING_COOKIE = "oauth_pending";

const base = { httpOnly: true, sameSite: "lax", secure: env.NODE_ENV === "production" } as const;

// The flow's state, only for the callback (NFR-1).
export function buildFlowCookie(state: string): string {
  return serializeCookie(FLOW_COOKIE, state, { ...base, path: "/api/auth/callback", maxAge: FLOW_TTL_SECONDS });
}

export function clearFlowCookie(): string {
  return serializeCookie(FLOW_COOKIE, "", { ...base, path: "/api/auth/callback", maxAge: 0 });
}

// A step still to finish: choose a username, connect, or a two-step code.
export function buildPendingCookie(id: string): string {
  return serializeCookie(PENDING_COOKIE, id, { ...base, path: "/", maxAge: FLOW_TTL_SECONDS });
}

export function clearPendingCookie(): string {
  return serializeCookie(PENDING_COOKIE, "", { ...base, path: "/", maxAge: 0 });
}
