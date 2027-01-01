import { TRPCError } from "@trpc/server";

import { RATES } from "../../../../lib/enterprise/limits";
import { workspaceExportService } from "../../../../server/data/workspace-export";
import { AppError } from "../../../../server/errors/app-error";
import { resolveAuthenticatedUser, resolveRequestId } from "../../../../server/middleware/auth";
import { createRateLimitGuard } from "../../../../server/middleware/rateLimit";
import { plainResponse } from "../../../../server/work/download";
import { runAsViewer } from "../../../../server/two-step/requirement";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Downloads an export (H7 FRD, FR-74): checks that the signed-in person may
// export the workspace (or read its audit log) now, then redirects to a
// storage URL that works for 15 minutes. The page's links never go stale.
const limit = createRateLimitGuard({ routeKey: "exports.download", limit: RATES.read, windowSeconds: 60 });

export async function GET(request: Request, { params }: { params: Promise<{ exportId: string }> }): Promise<Response> {
  const { exportId } = await params;
  const user = await resolveAuthenticatedUser(request.headers);
  if (!user) {
    const login = new URL("/login", request.url);
    login.searchParams.set("next", `/api/exports/${encodeURIComponent(exportId)}`);
    return Response.redirect(login, 303);
  }
  try {
    await limit(user.id, resolveRequestId(request.headers));
    const url = await runAsViewer(user, () => workspaceExportService.downloadUrl(user.id, exportId));
    return new Response(null, { status: 302, headers: { location: url, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") return plainResponse(404, error.message);
    if (error instanceof AppError && error.code === "BAD_REQUEST") return plainResponse(503, "Files are not available right now.");
    if (error instanceof TRPCError && error.code === "TOO_MANY_REQUESTS") return plainResponse(429, "Too many downloads. Try again in a minute.");
    throw error;
  }
}
