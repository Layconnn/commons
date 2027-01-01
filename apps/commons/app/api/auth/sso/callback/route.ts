import { TRPCError } from "@trpc/server";

import { AUTH_NOTICE_KEY, SSO_ERROR_PREFIX } from "../../../../../lib/enterprise/sso-messages";
import { resolveClientIp } from "../../../../../server/api/trpc";
import { withLiveChanges } from "../../../../../server/live/publish";
import { resolveRequestId } from "../../../../../server/middleware/auth";
import { parseCookies } from "../../../../../server/middleware/cookies";
import { createRateLimitGuardByKey, UNKNOWN_CLIENT } from "../../../../../server/middleware/rateLimit";
import { clientOf } from "../../../../../server/services/session.service";
import { finishFlow } from "../../../../../server/sso/flow";
import { buildAuthCookies } from "../../../../../server/utils/auth-cookies";
import { moveOn } from "../../../../../server/utils/move-on";
import { buildPendingCookie, clearPendingCookie } from "../../../../../server/utils/oauth-cookies";
import { SSO_FLOW_COOKIE, clearSsoFlowCookie } from "../../../../../server/utils/sso-cookies";

export const dynamic = "force-dynamic";

// Where a workspace's identity provider sends the person back (H7 FR-60):
// signed in, one step to prove an existing account, or a plain reason. A
// test returns to the settings page instead and never touches the session.
const callbackRateLimit = createRateLimitGuardByKey({ routeKey: "sso.callback", limit: 20, windowSeconds: 60 });

export async function GET(request: Request): Promise<Response> {
  const ip = resolveClientIp(request.headers);
  try {
    await callbackRateLimit(ip ?? UNKNOWN_CLIENT, resolveRequestId(request.headers));
  } catch (error) {
    if (error instanceof TRPCError && error.code === "TOO_MANY_REQUESTS") return moveOn("/login?error=rate", [clearSsoFlowCookie()]);
    throw error;
  }
  const outcome = await withLiveChanges(() => finishFlow({
    params: new URL(request.url).searchParams,
    cookieState: parseCookies(request.headers.get("cookie"))[SSO_FLOW_COOKIE] ?? null,
    client: { ...clientOf(request.headers), ip },
  }));
  const done = [clearSsoFlowCookie()];
  switch (outcome.kind) {
    case "signed-in":
      return moveOn(outcome.to, [...done, ...buildAuthCookies(outcome.tokens), clearPendingCookie()], { csrf_token: outcome.tokens.csrfToken });
    case "pending":
      return moveOn(outcome.to, [...done, buildPendingCookie(outcome.pendingId)]);
    case "tested":
      return moveOn(outcome.to, done);
    case "error": {
      const code = `${SSO_ERROR_PREFIX}${outcome.failure}`;
      if (outcome.test) return moveOn(`${outcome.to}?test=${outcome.failure}`, done);
      return moveOn(`${outcome.to}?error=${code}`, done, { [AUTH_NOTICE_KEY]: JSON.stringify({ code, message: outcome.message }) });
    }
  }
}
