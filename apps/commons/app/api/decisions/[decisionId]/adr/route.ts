import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { RATES } from "../../../../../lib/work/limits";
import { AppError } from "../../../../../server/errors/app-error";
import { resolveAuthenticatedUser, resolveRequestId } from "../../../../../server/middleware/auth";
import { createRateLimitGuard } from "../../../../../server/middleware/rateLimit";
import { captureError } from "../../../../../server/observability/sentry";
import { adrService } from "../../../../../server/services/adr.service";
import { attachment, plainResponse } from "../../../../../server/work/download";
import { runAsViewer } from "../../../../../server/two-step/requirement";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Download as ADR (work FRD, F16.1, FR-72; TDD, APIs): GET one decision as
// NNNN-<slug>.md for any member, names on unless ?names=0. A plain link from
// the record's menu, so it is signed in by the session cookie; a decision
// outside the reader's workspaces answers 404 like every other read.
const paramsSchema = z.object({ decisionId: z.string().cuid() });
const limit = createRateLimitGuard({ routeKey: "adr.download", limit: RATES.adrDownload, windowSeconds: 60 });
const NOT_FOUND = "This decision does not exist, or you no longer have access to it.";

export async function GET(request: Request, { params }: { params: Promise<{ decisionId: string }> }): Promise<Response> {
  const parsed = paramsSchema.safeParse(await params);
  if (!parsed.success) return plainResponse(404, NOT_FOUND);
  const { decisionId } = parsed.data;
  const url = new URL(request.url);
  const user = await resolveAuthenticatedUser(request.headers);
  if (!user) {
    const login = new URL("/login", request.url);
    login.searchParams.set("next", `/api/decisions/${decisionId}/adr${url.search}`);
    return Response.redirect(login, 303);
  }
  try {
    await limit(user.id, resolveRequestId(request.headers));
    const file = await runAsViewer(user, () => adrService.fileByDecision(user.id, { decisionId, names: url.searchParams.get("names") !== "0", origin: url.origin }));
    return attachment(file.markdown, "text/markdown; charset=utf-8", file.fileName);
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") return plainResponse(404, NOT_FOUND);
    if (error instanceof AppError) return plainResponse(403, error.message);
    if (error instanceof TRPCError && error.code === "TOO_MANY_REQUESTS") return plainResponse(429, "Too many downloads. Try again in a minute.");
    captureError(error, { route: "decisions/adr" });
    return plainResponse(500, "Could not download this ADR. Please try again.");
  }
}
