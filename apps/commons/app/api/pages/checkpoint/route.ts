import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { AppError } from "../../../../server/errors/app-error";
import { prisma } from "../../../../server/db/prisma";
import { withLiveChanges } from "../../../../server/live/publish";
import { resolveAuthenticatedUser } from "../../../../server/middleware/auth";
import { createRateLimitGuard } from "../../../../server/middleware/rateLimit";
import { captureError } from "../../../../server/observability/sentry";
import { derivePage } from "../../../../server/pages/derive";
import { requirePage } from "../../../../server/pages/page.access";
import { keepSessionVersion } from "../../../../server/pages/sweep";
import { sameOrigin } from "../../../../server/realtime/same-origin";
import { runAsViewer } from "../../../../server/two-step/requirement";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// The beacon an open page sends on pagehide (knowledge TDD, APIs; FR-20,
// FR-39): navigator.sendBeacon can't call tRPC, so it posts { pageId } here.
// The page is derived at once (search, backlinks and meta are fresh for the
// next reader) and the editing session ends with a version when it has
// authors not yet in one. Signed in by the session cookie; same-origin only.
const bodySchema = z.object({ pageId: z.string().cuid() });
const limit = createRateLimitGuard({ routeKey: "pages.checkpoint", limit: 60, windowSeconds: 60 });

export async function POST(request: Request): Promise<Response> {
  const headers = { "cache-control": "no-store" };
  if (!sameOrigin(request)) return new Response(null, { status: 403, headers });
  const user = await resolveAuthenticatedUser(request.headers);
  if (!user) return new Response(null, { status: 401, headers });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new Response(null, { status: 400, headers });
  try {
    await limit(user.id, `checkpoint-${parsed.data.pageId}`);
    // Readers end nothing; the derive and version are for editors' work.
    const page = await runAsViewer(user, () => requirePage(prisma, user.id, parsed.data.pageId, "read"));
    if (page.viewer.canEdit) {
      await withLiveChanges(async () => {
        await derivePage(page.id);
        await keepSessionVersion(page.id, new Date(), { idle: false });
      });
    }
  } catch (error) {
    if (error instanceof TRPCError && error.code === "TOO_MANY_REQUESTS") return new Response(null, { status: 429, headers });
    if (error instanceof AppError) return new Response(null, { status: error.code === "NOT_FOUND" ? 404 : 403, headers });
    captureError(error, { route: "pages/checkpoint" });
    return new Response(null, { status: 500, headers });
  }
  return new Response(null, { status: 204, headers });
}
