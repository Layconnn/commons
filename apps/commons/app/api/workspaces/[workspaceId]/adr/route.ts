import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { adrZipQuerySchema } from "@repo/validators/adr";

import { RATES } from "../../../../../lib/work/limits";
import { AppError } from "../../../../../server/errors/app-error";
import { resolveAuthenticatedUser, resolveRequestId } from "../../../../../server/middleware/auth";
import { createRateLimitGuard } from "../../../../../server/middleware/rateLimit";
import { captureError } from "../../../../../server/observability/sentry";
import { adrFilterFromQuery, adrService } from "../../../../../server/services/adr.service";
import { attachment, plainResponse } from "../../../../../server/work/download";
import { runAsViewer } from "../../../../../server/two-step/requirement";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

// Export ADRs (work FRD, F16.2, FR-73; TDD, APIs): GET the zip for any
// member, ?types=ADR,RFC&statuses=DECIDED,SUPERSEDED&names=1. The archive is
// compressed while decisions are read, 100 at a time, up to 2,000.
const paramsSchema = z.object({ workspaceId: z.string().cuid() });
const limit = createRateLimitGuard({ routeKey: "adr.zip", limit: RATES.adrZip, windowSeconds: 60 });
const NOT_FOUND = "This workspace does not exist, or you no longer have access to it.";

export async function GET(request: Request, { params }: { params: Promise<{ workspaceId: string }> }): Promise<Response> {
  const parsed = paramsSchema.safeParse(await params);
  if (!parsed.success) return plainResponse(404, NOT_FOUND);
  const { workspaceId } = parsed.data;
  const url = new URL(request.url);
  const query = adrZipQuerySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!query.success) return plainResponse(400, "Choose decision types and statuses from the list.");
  const user = await resolveAuthenticatedUser(request.headers);
  if (!user) {
    const login = new URL("/login", request.url);
    login.searchParams.set("next", `/api/workspaces/${workspaceId}/adr${url.search}`);
    return Response.redirect(login, 303);
  }
  try {
    await limit(user.id, resolveRequestId(request.headers));
    const zip = await runAsViewer(user, () => adrService.zip(user.id, { workspaceId, filter: adrFilterFromQuery(query.data), origin: url.origin }));
    return attachment(zip.stream, "application/zip", zip.fileName);
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") return plainResponse(404, NOT_FOUND);
    if (error instanceof AppError && error.code === "BAD_REQUEST") return plainResponse(400, error.message);
    if (error instanceof AppError) return plainResponse(403, error.message);
    if (error instanceof TRPCError && error.code === "TOO_MANY_REQUESTS") return plainResponse(429, "Too many exports. Try again in a minute.");
    captureError(error, { route: "workspaces/adr" });
    return plainResponse(500, "Could not export ADRs. Please try again.");
  }
}
