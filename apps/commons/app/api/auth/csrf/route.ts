import { resolveAuthenticatedUser } from "../../../../server/middleware/auth";
import { readCsrfCookie } from "../../../../server/middleware/csrf";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// The caller's own CSRF token, for a tab that did not sign in itself (#530):
// the cookie is HttpOnly, so the page cannot read it. Only Commons pages can
// read the answer: there are no CORS headers, and a browser that says the
// request came from anywhere else is refused. Never cached, never logged.
const headers = {
  "cache-control": "no-store",
  "cross-origin-resource-policy": "same-origin",
  "x-content-type-options": "nosniff",
};

export async function GET(request: Request): Promise<Response> {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return new Response(null, { status: 403, headers });
  const user = await resolveAuthenticatedUser(request.headers);
  const csrfToken = readCsrfCookie(request.headers);
  if (!user || !csrfToken) return new Response(null, { status: 204, headers });
  // userId lets a tab that still shows another account stop before it saves.
  return Response.json({ csrfToken, userId: user.id }, { headers });
}
