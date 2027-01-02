import { TRPCError } from "@trpc/server";
import { pushOpenedInputSchema } from "@repo/validators/push";

import { AppError } from "../../../../server/errors/app-error";
import { withLiveChanges } from "../../../../server/live/publish";
import { resolveAuthenticatedUser, resolveRequestId } from "../../../../server/middleware/auth";
import { createRateLimitGuard } from "../../../../server/middleware/rateLimit";
import { notificationService } from "../../../../server/services/notification.service";
import { runAsViewer } from "../../../../server/two-step/requirement";

export const dynamic = "force-dynamic";

// The service worker reports a push that was opened (real time TDD, APIs;
// FRD FR-60): its notification is marked read, as if opened from the Inbox,
// and every tab's Inbox and badge update live. Same-origin only; the session
// cookie says whose notification it is.
const openedRateLimit = createRateLimitGuard({ routeKey: "push.opened", limit: 120, windowSeconds: 60 });

const json = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

export async function POST(request: Request): Promise<Response> {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return json(403, { status: "forbidden" });
  const user = await resolveAuthenticatedUser(request.headers);
  if (!user) return json(401, { status: "unauthorized" });

  const parsed = pushOpenedInputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json(400, { status: "bad_request" });

  const requestId = resolveRequestId(request.headers);
  try {
    await openedRateLimit(user.id, requestId);
    await runAsViewer(user, () => withLiveChanges(() => notificationService.markAsRead(user.id, { notificationId: parsed.data.notificationId }, { requestId })));
    return json(200, { status: "ok" });
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") return json(404, { status: "not_found" });
    if (error instanceof TRPCError && error.code === "TOO_MANY_REQUESTS") return json(429, { status: "too_many_requests" });
    throw error;
  }
}
