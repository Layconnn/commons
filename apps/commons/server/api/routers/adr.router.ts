import {
  type AdrPreview,
  type AdrPublishResult,
  type AdrPublishStatus,
  type AdrPublishTarget,
  adrPreviewInputSchema,
  adrPublishInputSchema,
  adrPublishStatusInputSchema,
  adrPublishTargetsInputSchema,
} from "@repo/validators/adr";

import { RATES } from "../../../lib/work/limits";
import { AppError, execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// ADR export (work TDD, APIs; FRD FR-72 to FR-75). Budgets from NFR-9: ADR
// download 30, ADR publish 2 per member per minute. The single file and the
// zip are routes (app/api/decisions/[decisionId]/adr and
// app/api/workspaces/[workspaceId]/adr), which row 10 adds.
// Registered by row 1 with final inputs, budgets and output types; row 10
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const adrRouter = createTRPCRouter({
  preview: limited("adr.preview", RATES.adrDownload).input(adrPreviewInputSchema).query(() => execute<AdrPreview>(notBuiltYet)),
  publishTargets: limited("adr.publishTargets", RATES.taskRead).input(adrPublishTargetsInputSchema).query(() => execute<AdrPublishTarget[]>(notBuiltYet)),
  publish: limited("adr.publish", RATES.adrPublish).input(adrPublishInputSchema).mutation(() => execute<AdrPublishResult>(notBuiltYet)),
  publishStatus: limited("adr.publishStatus", RATES.taskRead).input(adrPublishStatusInputSchema).query(() => execute<AdrPublishStatus>(notBuiltYet)),
});
