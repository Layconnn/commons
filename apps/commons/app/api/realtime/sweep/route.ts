import { withLiveChanges } from "../../../../server/live/publish";
import { runDue } from "../../../../server/services/realtime-due.service";
import { isScheduler, schedulerConfigured } from "../../../../server/utils/scheduler-auth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// The 5-minute sweep (real time TDD, Background work; FRD FR-43, NFR-6,
// NFR-11): runs every overdue scheduled message, reminder and poll closing,
// then arms what comes within QStash's 7-day window. Called by
// .github/workflows/realtime-sweep.yml with the shared DIGEST_RUN_SECRET; it
// answers done: false when its time ran out, and the workflow calls again.
const TIME_BUDGET_MS = 45_000;

export async function POST(request: Request): Promise<Response> {
  const headers = { "cache-control": "no-store" };
  if (!schedulerConfigured()) return Response.json({ status: "not configured" }, { status: 503, headers });
  if (!isScheduler(request)) return Response.json({ status: "unauthorized" }, { status: 401, headers });
  const result = await withLiveChanges(() => runDue(new Date(), Date.now() + TIME_BUDGET_MS));
  return Response.json({ status: "ok", ...result }, { headers });
}
