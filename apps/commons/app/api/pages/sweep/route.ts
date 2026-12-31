import { withLiveChanges } from "../../../../server/live/publish";
import { runKnowledgeSweep } from "../../../../server/pages/sweep";
import { isScheduler, schedulerConfigured } from "../../../../server/utils/scheduler-auth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// The knowledge sweep (knowledge TDD, Background work; NFR-12, NFR-13):
// derive catch-up, session-end versions, then the trash purge, version
// thinning and verification reminders. Called every 10 minutes by
// .github/workflows/knowledge-sweep.yml with the shared DIGEST_RUN_SECRET; it
// answers done: false when its time ran out, and the workflow calls again.
const TIME_BUDGET_MS = 45_000;

export async function POST(request: Request): Promise<Response> {
  const headers = { "cache-control": "no-store" };
  if (!schedulerConfigured()) return Response.json({ status: "not configured" }, { status: 503, headers });
  if (!isScheduler(request)) return Response.json({ status: "unauthorized" }, { status: 401, headers });
  const result = await withLiveChanges(() => runKnowledgeSweep(new Date(), Date.now() + TIME_BUDGET_MS));
  return Response.json({ status: "ok", ...result }, { headers });
}
