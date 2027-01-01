import { TRPCError } from "@trpc/server";

import { AUDIT_FILE_TYPES, auditFileName } from "../../../../../lib/enterprise/audit-csv";
import { AUDIT_DIRECT_EXPORT_MAX, RATES } from "../../../../../lib/enterprise/limits";
import { auditFile } from "../../../../../server/audit/audit.service";
import { readAuditExport } from "../../../../../server/audit/export-token";
import { prisma } from "../../../../../server/db/prisma";
import { AppError } from "../../../../../server/errors/app-error";
import { resolveAuthenticatedUser, resolveRequestId } from "../../../../../server/middleware/auth";
import { createRateLimitGuard } from "../../../../../server/middleware/rateLimit";
import { captureError } from "../../../../../server/observability/sentry";
import { requireWorkspaceAction } from "../../../../../server/services/workspace.access";
import { WORKSPACE_ACTIONS } from "../../../../../server/services/workspace.permissions";
import { attachment, plainResponse } from "../../../../../server/work/download";
import { runAsViewer } from "../../../../../server/two-step/requirement";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

// The audit log as a file (H7 FRD, FR-29; TDD, Audit log): GET ?t=<token>,
// where the token is what audit.export signed for this person a few minutes
// ago, with the filters and the last moment to include. Streamed a page at a
// time, up to 10,000 entries.
const limit = createRateLimitGuard({ routeKey: "audit.download", limit: RATES.auditExport, windowSeconds: 60 });
const EXPIRED = "This download link has expired. Export again from the audit log.";

export async function GET(request: Request, { params }: { params: Promise<{ workspaceId: string }> }): Promise<Response> {
  const { workspaceId } = await params;
  const user = await resolveAuthenticatedUser(request.headers);
  if (!user) return plainResponse(401, "Sign in to download the audit log.");
  const grant = readAuditExport(new URL(request.url).searchParams.get("t") ?? "");
  if (!grant || grant.userId !== user.id || grant.workspaceId !== workspaceId) return plainResponse(403, EXPIRED);
  try {
    const requestId = resolveRequestId(request.headers);
    await limit(user.id, requestId);
    await runAsViewer(user, () => requireWorkspaceAction(workspaceId, user.id, WORKSPACE_ACTIONS.VIEW_AUDIT_LOG, requestId));
    const { slug } = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { slug: true } });
    const chunks = auditFile(workspaceId, { ...grant, max: AUDIT_DIRECT_EXPORT_MAX });
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { value, done } = await chunks.next();
          if (done) controller.close();
          else controller.enqueue(encoder.encode(value));
        } catch (error) {
          // The download fails in the browser instead of ending early as if complete.
          captureError(error, { route: "workspaces/audit" });
          controller.error(error);
        }
      },
      async cancel() {
        await chunks.return(undefined);
      },
    });
    return attachment(stream, AUDIT_FILE_TYPES[grant.format], auditFileName(slug, grant.format, grant.until));
  } catch (error) {
    if (error instanceof AppError) return plainResponse(403, "You don't have access to this audit log.");
    if (error instanceof TRPCError && error.code === "TOO_MANY_REQUESTS") return plainResponse(429, "Too many exports. Try again in a minute.");
    captureError(error, { route: "workspaces/audit" });
    return plainResponse(500, "Could not export the audit log. Please try again.");
  }
}
