import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { AppError } from "../../../../../server/errors/app-error";
import { resolveAuthenticatedUser, resolveRequestId } from "../../../../../server/middleware/auth";
import { createRateLimitGuard } from "../../../../../server/middleware/rateLimit";
import { captureError } from "../../../../../server/observability/sentry";
import { pageExportService } from "../../../../../server/services/page-export.service";
import { runAsViewer } from "../../../../../server/two-step/requirement";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// "Export as Markdown" and "Export as CSV" (knowledge FRD, FR-74; TDD, APIs):
// GET ?format=md for a page, ?format=csv for a database, for any reader. A
// plain link from the page menu, so it is signed in by the session cookie;
// someone else's private page answers 404 like every other page read
// (NFR-2). The file is built on request and never stored.
const paramsSchema = z.object({ pageId: z.string().cuid() });
const formatSchema = z.enum(["md", "csv"]);
const limit = createRateLimitGuard({ routeKey: "pages.export", limit: 30, windowSeconds: 60 });

const plain = (status: number, text: string) =>
  new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });

// RFC 6266: an ASCII fallback and the UTF-8 name.
function disposition(fileName: string) {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

export async function GET(request: Request, { params }: { params: Promise<{ pageId: string }> }): Promise<Response> {
  const parsedParams = paramsSchema.safeParse(await params);
  const url = new URL(request.url);
  const format = formatSchema.safeParse(url.searchParams.get("format") ?? "md");
  if (!parsedParams.success) return plain(404, "This page does not exist, or you no longer have access to it.");
  if (!format.success) return plain(400, "Choose format=md or format=csv.");
  const { pageId } = parsedParams.data;
  const user = await resolveAuthenticatedUser(request.headers);
  if (!user) {
    const login = new URL("/login", request.url);
    login.searchParams.set("next", `/api/pages/${pageId}/export?format=${format.data}`);
    return Response.redirect(login, 303);
  }
  try {
    await limit(user.id, resolveRequestId(request.headers));
    const file = await runAsViewer(user, () => (format.data === "csv"
      ? pageExportService.csv(user.id, pageId)
      : pageExportService.markdown(user.id, pageId, { origin: url.origin })));
    return new Response(file.body, {
      status: 200,
      headers: {
        "content-type": file.contentType,
        "content-disposition": disposition(file.fileName),
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
      },
    });
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") return plain(404, "This page does not exist, or you no longer have access to it.");
    if (error instanceof AppError && error.code === "BAD_REQUEST") return plain(400, error.message);
    if (error instanceof AppError) return plain(403, error.message);
    if (error instanceof TRPCError && error.code === "TOO_MANY_REQUESTS") return plain(429, "Too many exports. Try again in a minute.");
    captureError(error, { route: "pages/export" });
    return plain(500, "Could not export this page. Please try again.");
  }
}
