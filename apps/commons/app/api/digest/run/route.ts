import { pruneAi } from "../../../../server/ai/cache";
import { env } from "../../../../server/env";
import { prepareDigestBriefs } from "../../../../server/intelligence/digest-brief.service";
import { captureError } from "../../../../server/observability/sentry";
import { configuredSender } from "../../../../server/services/email/email";
import { runDigest } from "../../../../server/services/digest/digest.runner";
import { isScheduler, schedulerConfigured } from "../../../../server/utils/scheduler-auth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Starts (or continues) today's digest run. Called by
// .github/workflows/daily-digest.yml with the shared DIGEST_RUN_SECRET; it
// answers done: false until a call finds nobody left (daily digest PRD).
const TIME_BUDGET_MS = 45_000;
// The part of it the workspace briefs may use (H6 FR-45); the digest gets
// the rest, and a later call carries on with briefs not made yet.
const BRIEF_BUDGET_MS = 25_000;

export async function POST(request: Request): Promise<Response> {
  const headers = { "cache-control": "no-store" };
  if (!schedulerConfigured()) return Response.json({ status: "not configured" }, { status: 503, headers });
  if (!isScheduler(request)) return Response.json({ status: "unauthorized" }, { status: 401, headers });
  const now = new Date();
  const started = Date.now();
  // Intelligence (H6 FR-7, FR-16): expired AI cache rows and usage older than
  // 90 days. A failure never stops the digest.
  await pruneAi(now).catch((error: unknown) => captureError(error, { area: "ai-prune" }));
  // H6 slots (digest run): row 7 prepares the workspace briefs here, before the digest.
  await prepareDigestBriefs(now, started + BRIEF_BUDGET_MS);
  // /H6 slots
  const result = await runDigest({
    sender: configuredSender(),
    delivery: env.DIGEST_DELIVERY,
    allowlist: (env.DIGEST_ALLOWLIST ?? "").split(","),
    deadline: started + TIME_BUDGET_MS,
    pauseMs: 550,
  });
  return Response.json({ status: "ok", ...result }, { headers });
}
