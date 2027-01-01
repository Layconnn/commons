import { TRPCError } from "@trpc/server";

import { ssoLookupInputSchema } from "@repo/validators/enterprise";

import { RATES } from "../../../../../lib/enterprise/limits";
import { SSO_ERROR_PREFIX } from "../../../../../lib/enterprise/sso-messages";
import { resolveClientIp } from "../../../../../server/api/trpc";
import { resolveRequestId } from "../../../../../server/middleware/auth";
import { createRateLimitGuardByKey, UNKNOWN_CLIENT } from "../../../../../server/middleware/rateLimit";
import { startSignIn } from "../../../../../server/sso/flow";
import { SsoError } from "../../../../../server/sso/oidc";
import { siteOrigin } from "../../../../../server/utils/site-origin";
import { buildSsoFlowCookie } from "../../../../../server/utils/sso-cookies";

export const dynamic = "force-dynamic";

// Continue with SSO (H7 FR-59): the email's workspace decides where to go.
// Ten starts a minute per address and per email (NFR-9).
const byAddress = createRateLimitGuardByKey({ routeKey: "sso.start", limit: RATES.ssoStart, windowSeconds: 60 });
const byEmail = createRateLimitGuardByKey({ routeKey: "sso.start.email", limit: RATES.ssoStart, windowSeconds: 60 });

function go(location: string, cookies: string[] = []): Response {
  const headers = new Headers({ location, "cache-control": "no-store", "referrer-policy": "no-referrer" });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(null, { status: 302, headers });
}

export async function GET(request: Request): Promise<Response> {
  const origin = siteOrigin(request.headers);
  const login = (code: string) => go(`${origin}/login?error=${code}`);
  const params = new URL(request.url).searchParams;
  const parsed = ssoLookupInputSchema.safeParse({ email: params.get("email") ?? "" });
  const requestId = resolveRequestId(request.headers);
  try {
    await byAddress(resolveClientIp(request.headers) ?? UNKNOWN_CLIENT, requestId);
    if (!parsed.success) return login(`${SSO_ERROR_PREFIX}unavailable`);
    await byEmail(parsed.data.email, requestId);
    const { url, state } = await startSignIn({ email: parsed.data.email, next: params.get("next"), origin });
    return go(url, [buildSsoFlowCookie(state)]);
  } catch (error) {
    if (error instanceof TRPCError && error.code === "TOO_MANY_REQUESTS") return login("rate");
    if (error instanceof SsoError) return login(`${SSO_ERROR_PREFIX}${error.failure}`);
    throw error;
  }
}
