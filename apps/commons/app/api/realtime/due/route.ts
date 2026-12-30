import { withLiveChanges } from "../../../../server/live/publish";
import { captureError } from "../../../../server/observability/sentry";
import { verifyQStash } from "../../../../server/realtime/qstash";
import { runDueItem } from "../../../../server/services/realtime-due.service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// QStash calls this at a scheduled message's, reminder's or poll's time (real
// time TDD, APIs and Background work; FRD FR-43, FR-46, NFR-6, NFR-11). The
// signature is checked with the current and next signing keys; the body only
// names a kind and an id, and the runner re-reads everything. A call for an
// item that is no longer pending or not yet due (edited later) does nothing.
export async function POST(request: Request): Promise<Response> {
  const headers = { "cache-control": "no-store" };
  const verified = await verifyQStash(request);
  if (!verified.valid) return Response.json({ status: "unauthorized" }, { status: 401, headers });
  try {
    // Live notices go out before the response, so open pages refresh even if
    // the function is frozen right after.
    const result = await withLiveChanges(() => runDueItem(verified.call.kind, verified.call.id));
    return Response.json({ status: "ok", ...result }, { headers });
  } catch (error) {
    // A 500 makes QStash retry; the sweep is the backstop either way.
    captureError(error, { area: "realtime-due", kind: verified.call.kind });
    return Response.json({ status: "error" }, { status: 500, headers });
  }
}
