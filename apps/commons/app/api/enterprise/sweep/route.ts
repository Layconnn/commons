import { SWEEP_BUDGET_MS } from "../../../../lib/enterprise/limits";
import { runEnterpriseSweep } from "../../../../server/enterprise/sweep";
import { withLiveChanges } from "../../../../server/live/publish";
import { isScheduler, schedulerConfigured } from "../../../../server/utils/scheduler-auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

// The enterprise sweep (H7 TDD, Foundation; FRD FR-6): webhook retries,
// domain checks, guest expiry, retention, exports and import clean-up, then
// pruning. Called every 10 minutes by .github/workflows/enterprise-sweep.yml
// with the shared DIGEST_RUN_SECRET; it answers done: false when its time ran
// out, and the workflow calls again.
export async function POST(request: Request): Promise<Response> {
  const headers = { "cache-control": "no-store" };
  if (!schedulerConfigured()) return Response.json({ status: "not configured" }, { status: 503, headers });
  if (!isScheduler(request)) return Response.json({ status: "unauthorized" }, { status: 401, headers });
  const result = await withLiveChanges(() => runEnterpriseSweep(new Date(), Date.now() + SWEEP_BUDGET_MS));
  return Response.json({ status: "ok", ...result }, { headers });
}
