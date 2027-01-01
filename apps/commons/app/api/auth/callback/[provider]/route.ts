import { TRPCError } from "@trpc/server";

import { resolveRequestId } from "../../../../../server/middleware/auth";
import { AUTH_NOTICE_KEY } from "../../../../../lib/enterprise/sso-messages";
import { parseCookies } from "../../../../../server/middleware/cookies";
import { createRateLimitGuardByKey, UNKNOWN_CLIENT } from "../../../../../server/middleware/rateLimit";
import { resolveClientIp } from "../../../../../server/api/trpc";
import { oauthService } from "../../../../../server/services/oauth.service";
import { clientOf } from "../../../../../server/services/session.service";
import { moveOn } from "../../../../../server/utils/move-on";
import { buildAuthCookies } from "../../../../../server/utils/auth-cookies";
import { FLOW_COOKIE, PENDING_COOKIE, buildPendingCookie, clearFlowCookie, clearPendingCookie } from "../../../../../server/utils/oauth-cookies";

export const dynamic = "force-dynamic";

// Where Google and GitHub send the person back (Google and GitHub sign-in TDD).
// It signs in, records a step still to finish, connects, or confirms, then
// moves on (server/utils/move-on.ts). After signing in, the page also hands
// the tab its CSRF token, as the sign-in form does from its response, and the
// provider just connected, for the notice (FRD F3.4).
const callbackRateLimit = createRateLimitGuardByKey({ routeKey: "auth.providerCallback", limit: 20, windowSeconds: 60 });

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
      return moveOn(outcome.to, [clearFlowCookie(), ...buildAuthCookies(outcome.tokens), ...(outcome.connected ? [clearPendingCookie()] : [])], { csrf_token: outcome.tokens.csrfToken, provider_connected: outcome.connected });
    case "pending":
      return moveOn(outcome.to, [clearFlowCookie(), buildPendingCookie(outcome.pendingId)]);
    case "done":
      return moveOn(outcome.to, [clearFlowCookie()]);
    case "error":
      // Require SSO refused it (H7 FR-62): the sentence names the workspace.
      return moveOn(withError(outcome.to, outcome.code, provider), [clearFlowCookie()], { [AUTH_NOTICE_KEY]: outcome.message && JSON.stringify({ code: outcome.code, message: outcome.message }) });
  }
}
