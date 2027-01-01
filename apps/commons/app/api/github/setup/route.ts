import { TRPCError } from "@trpc/server";

import { resolveClientIp } from "../../../../server/api/trpc";
import { resolveAuthenticatedUser, resolveRequestId } from "../../../../server/middleware/auth";
import { createRateLimitGuardByKey, UNKNOWN_CLIENT } from "../../../../server/middleware/rateLimit";
import { withLiveChanges } from "../../../../server/live/publish";
import { githubService, type SetupOutcome } from "../../../../server/services/github.service";
import { runAsViewer } from "../../../../server/two-step/requirement";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Where GitHub sends a manager back after installing or authorizing the
// Commons GitHub App (work TDD, Connect; FRD F12.2, FR-48, NFR-13).
//
// The session cookies are SameSite=Strict, so the first request (begun on
// github.com) arrives without them: it answers with a same-site page that
// loads this URL again with hop=1, which carries them (the sign-in callback
// does the same). The second request checks the signed state, the user and
// the installation, then moves on to GitHub settings with the outcome. The
// code is spent once and nothing GitHub issued is kept.
const setupRateLimit = createRateLimitGuardByKey({ routeKey: "github.setup", limit: 20, windowSeconds: 60 });
const PREFIX = /^[A-Z][A-Z0-9]{1,4}$/;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function page(to: string, title: string, text: string): Response {
  const href = escapeHtml(to);
  const literal = JSON.stringify(to).replace(/</g, "\\u003c");
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)} · Commons</title><script>location.replace(${literal})</script></head><body><p>${escapeHtml(text)} <a href="${href}">Continue</a></p></body></html>`;
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    },
  });
}

// The failure page when the state names no workspace (it was forged or expired).
function failurePage(): Response {
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>GitHub · Commons</title><style>body{font-family:system-ui,sans-serif;max-width:36rem;margin:4rem auto;padding:0 1rem;line-height:1.6;color:#1f2a24;background:#fbfaf6}@media (prefers-color-scheme:dark){body{color:#e8eee9;background:#111613}a{color:#9fd3b4}}a{color:#1f6b45}</style></head><body><h1>GitHub</h1><p>We couldn't confirm that installation. Try again from Commons.</p><p><a href="/workspace">Back to Commons</a></p></body></html>`;
  return new Response(body, { status: 400, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff" } });
}

function outcomeResponse(outcome: SetupOutcome): Response {
  if (outcome.kind === "done") return page(outcome.to, "GitHub", "Connected.");
  if (!outcome.workspaceId) return failurePage();
  const query = new URLSearchParams({ error: outcome.code });
  if (outcome.code === "prefix" && outcome.prefix && PREFIX.test(outcome.prefix)) query.set("prefix", outcome.prefix);
  return page(`/workspace/${outcome.workspaceId}/settings/github?${query}`, "GitHub", "Back to GitHub settings.");
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  try {
    await setupRateLimit(resolveClientIp(request.headers) ?? UNKNOWN_CLIENT, resolveRequestId(request.headers));
  } catch (error) {
    if (error instanceof TRPCError && error.code === "TOO_MANY_REQUESTS") return failurePage();
    throw error;
  }

  // First arrival from github.com: hop once on this site so the cookies come.
  if (url.searchParams.get("hop") !== "1") {
    const next = new URL(url);
    next.searchParams.set("hop", "1");
    return page(`${next.pathname}${next.search}`, "GitHub", "Finishing the GitHub connection…");
  }

  const user = await resolveAuthenticatedUser(request.headers);
  if (!user) {
    // Signed out: sign in, then come back here (the state is still unspent).
    const back = new URL(url);
    back.searchParams.delete("hop");
    return page(`/login?next=${encodeURIComponent(`${back.pathname}${back.search}`)}`, "Sign in", "Sign in to finish connecting GitHub.");
  }

  const outcome = await runAsViewer(user, () => withLiveChanges(() => githubService.completeSetup({
    userId: user.id,
    state: url.searchParams.get("state"),
    code: url.searchParams.get("code"),
    installationId: url.searchParams.get("installation_id"),
    ticket: url.searchParams.get("ticket"),
    pick: url.searchParams.get("pick"),
  })));
  return outcomeResponse(outcome);
}
