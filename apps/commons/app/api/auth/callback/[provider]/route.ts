import { TRPCError } from "@trpc/server";

import { resolveRequestId } from "../../../../../server/middleware/auth";
import { parseCookies } from "../../../../../server/middleware/cookies";
import { createRateLimitGuardByKey, UNKNOWN_CLIENT } from "../../../../../server/middleware/rateLimit";
import { resolveClientIp } from "../../../../../server/api/trpc";
import { oauthService } from "../../../../../server/services/oauth.service";
import { clientOf } from "../../../../../server/services/session.service";
import { buildAuthCookies } from "../../../../../server/utils/auth-cookies";
import { FLOW_COOKIE, PENDING_COOKIE, buildPendingCookie, clearFlowCookie, clearPendingCookie } from "../../../../../server/utils/oauth-cookies";

export const dynamic = "force-dynamic";

// Where Google and GitHub send the person back (Google and GitHub sign-in TDD).
// It signs in, records a step still to finish, connects, or confirms, then
// moves on with a same-site page rather than an HTTP redirect: the session
// cookies are SameSite=Strict, and a redirect chain that began at the
// provider would not carry them to the next page.
const callbackRateLimit = createRateLimitGuardByKey({ routeKey: "auth.providerCallback", limit: 20, windowSeconds: 60 });

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

// After signing in, the page also hands the tab its CSRF token, as the sign-in
// form does from its response (the cookie half is HttpOnly), and the provider
// just connected, for the notice (FRD F3.4).
function moveOn(to: string, cookies: string[], csrfToken?: string, connected?: string): Response {
  const href = escapeHtml(to);
  const literal = (value: string) => JSON.stringify(value).replace(/</g, "\\u003c");
  const script = csrfToken
    ? `<script>try{sessionStorage.setItem("csrf_token",${literal(csrfToken)});${connected ? `sessionStorage.setItem("provider_connected",${literal(connected)});` : ""}}catch(e){}location.replace(${literal(to)})</script>`
    : "";
  const headers = new Headers({
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8">${script ? "" : `<meta http-equiv="refresh" content="0;url=${href}">`}<title>Signing in · Commons</title>${script}</head><body><p>Signing in… <a href="${href}">Continue</a></p></body></html>`;
  return new Response(body, { status: 200, headers });
}

// The message names the provider (FRD F9).
function withError(to: string, code: string, provider: string): string {
  const url = new URL(to, "http://commons.local");
  url.searchParams.set("error", code);
  if (provider === "google" || provider === "github") url.searchParams.set("provider", provider);
  return `${url.pathname}${url.search}`;
}

export async function GET(request: Request, { params }: { params: Promise<{ provider: string }> }): Promise<Response> {
  const { provider } = await params;
  const url = new URL(request.url);
  try {
    await callbackRateLimit(resolveClientIp(request.headers) ?? UNKNOWN_CLIENT, resolveRequestId(request.headers));
  } catch (error) {
    if (error instanceof TRPCError && error.code === "TOO_MANY_REQUESTS") return moveOn("/login?error=rate", [clearFlowCookie()]);
    throw error;
  }

  const cookies = parseCookies(request.headers.get("cookie"));
  const outcome = await oauthService.callback({
    provider,
    code: url.searchParams.get("code"),
    state: url.searchParams.get("state"),
    cookieState: cookies[FLOW_COOKIE] ?? null,
    pendingId: cookies[PENDING_COOKIE] ?? null,
    error: url.searchParams.get("error"),
    client: clientOf(request.headers),
  });

  switch (outcome.kind) {
    case "signed-in":
      return moveOn(outcome.to, [clearFlowCookie(), ...buildAuthCookies(outcome.tokens), ...(outcome.connected ? [clearPendingCookie()] : [])], outcome.tokens.csrfToken, outcome.connected);
    case "pending":
      return moveOn(outcome.to, [clearFlowCookie(), buildPendingCookie(outcome.pendingId)]);
    case "done":
      return moveOn(outcome.to, [clearFlowCookie()]);
    case "error":
      return moveOn(withError(outcome.to, outcome.code, provider), [clearFlowCookie()]);
  }
}
