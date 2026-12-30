import { withLiveChanges } from "../../../../server/live/publish";
import { runDecisionReminders } from "../../../../server/services/decision-reminders.service";
import { isScheduler, schedulerConfigured } from "../../../../server/utils/scheduler-auth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Writes today's revisit and outcome review reminders (signature depth TDD,
// Background work; FRD FR-23, FR-27). Called every hour by
// .github/workflows/daily-digest.yml with the shared DIGEST_RUN_SECRET, before
// the digest. Running it again is a no-op (NFR-6).
export async function POST(request: Request): Promise<Response> {
  const headers = { "cache-control": "no-store" };
  if (!schedulerConfigured()) return Response.json({ status: "not configured" }, { status: 503, headers });
  if (!isScheduler(request)) return Response.json({ status: "unauthorized" }, { status: 401, headers });
  // Live notices are published before the response, so owners' open pages
  // refresh even when the function is frozen right after.
  const result = await withLiveChanges(() => runDecisionReminders());
  return Response.json({ status: "ok", ...result }, { headers });
}
