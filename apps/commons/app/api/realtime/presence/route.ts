import { resolveAuthenticatedUser } from "../../../../server/middleware/auth";
import { captureError } from "../../../../server/observability/sentry";
import { sameOrigin } from "../../../../server/realtime/same-origin";
import { presenceService } from "../../../../server/services/presence.service";
import { runAsViewer } from "../../../../server/two-step/requirement";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// The beacon a tab sends on pagehide (real time TDD, APIs; FR-30):
// navigator.sendBeacon can't call tRPC, so it posts here and the member reads
// as hidden at once instead of when the Redis mirror expires. Signed in by
// the session cookie; only same-origin pages may send it, so another site
// can't mark someone away.
export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return new Response(null, { status: 403 });
  const user = await resolveAuthenticatedUser(request.headers);
  if (!user) return new Response(null, { status: 401 });
  try {
    await runAsViewer(user, () => presenceService.set(user.id, { state: "hidden" }));
  } catch (error) {
    captureError(error, { route: "realtime/presence" });
  }
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}
