import { handleGitHubWebhook } from "../../../../server/github/webhook";
import { withLiveChanges } from "../../../../server/live/publish";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

// GitHub's webhook (work TDD, Webhook; FRD FR-50 to FR-52, NFR-2): verified,
// de-duplicated deliveries become link changes, history and work events;
// their live notices publish once the delivery is handled. Without the App
// it answers 503 without reading the body.
export async function POST(request: Request): Promise<Response> {
  return withLiveChanges(() => handleGitHubWebhook(request));
}
