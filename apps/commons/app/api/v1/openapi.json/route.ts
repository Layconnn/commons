import { env } from "../../../../server/env";
import { openApiDocument } from "../../../../server/rest/openapi";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// The OpenAPI 3.1 document of the REST API (H7 FR-40). Public: it describes
// endpoints, never data.
export function GET(request: Request): Response {
  const origin = (env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin).replace(/\/+$/, "");
  return Response.json(openApiDocument(origin), { headers: { "cache-control": "public, max-age=300", "access-control-allow-origin": "*" } });
}
