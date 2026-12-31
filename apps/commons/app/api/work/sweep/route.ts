import { withLiveChanges } from "../../../../server/live/publish";
import { runWorkSweep } from "../../../../server/work/sweep";
import { isScheduler, schedulerConfigured } from "../../../../server/utils/scheduler-auth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// The work sweep (work TDD, Background work; NFR-11, NFR-13): work events no
// request processed, pruning, then due notifications, cycles and the overdue
// trigger. Called every 10 minutes by .github/workflows/work-sweep.yml with
// the shared DIGEST_RUN_SECRET; it answers done: false when its time ran out,
// and the workflow calls again.
const TIME_BUDGET_MS = 45_000;

export async function POST(request: Request): Promise<Response> {
  const headers = { "cache-control": "no-store" };
  if (!schedulerConfigured()) return Response.json({ status: "not configured" }, { status: 503, headers });
  if (!isScheduler(request)) return Response.json({ status: "unauthorized" }, { status: 401, headers });
  const result = await withLiveChanges(() => runWorkSweep(new Date(), Date.now() + TIME_BUDGET_MS));
  return Response.json({ status: "ok", ...result }, { headers });
}
