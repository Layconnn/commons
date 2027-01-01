import {
  type BriefResult,
  type CachedBriefView,
  type CatchUpChanges,
  type CatchUpHomeCard,
  catchUpBriefInputSchema,
  catchUpCachedBriefInputSchema,
  catchUpChangesInputSchema,
  catchUpHomeCardsInputSchema,
  markCaughtUpInputSchema,
} from "@repo/validators/intelligence";

import { RATES } from "../../../lib/ai/limits";
import { execute } from "../../errors/app-error";
import { catchUpService } from "../../intelligence/catch-up.service";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Catch me up (H6 TDD, APIs; FRD FR-17 to FR-24). Queries never call the
// model: brief is the only procedure that does; cachedBrief reads it back, so
// live notices can refetch it freely. Budgets from NFR-9. Membership is
// checked by the service; the brief's AI state by runAi.
export const catchUpRouter = createTRPCRouter({
  homeCards: limited("catchUp.homeCards", RATES.read).input(catchUpHomeCardsInputSchema).query(({ ctx }) =>
    execute<CatchUpHomeCard[]>(() => catchUpService.homeCards(ctx.user.id)),
  ),
  changes: limited("catchUp.changes", RATES.changes).input(catchUpChangesInputSchema).query(({ ctx, input }) =>
    execute<CatchUpChanges>(() => catchUpService.changes(ctx.user.id, input)),
  ),
  cachedBrief: limited("catchUp.cachedBrief", RATES.read).input(catchUpCachedBriefInputSchema).query(({ ctx, input }) =>
    execute<CachedBriefView>(() => catchUpService.cachedBrief(ctx.user.id, input)),
  ),
  brief: limited("catchUp.brief", RATES.brief).input(catchUpBriefInputSchema).mutation(({ ctx, input }) =>
    execute<BriefResult>(() => catchUpService.brief(ctx.user.id, input)),
  ),
  markCaughtUp: limited("catchUp.markCaughtUp", RATES.markCaughtUp).input(markCaughtUpInputSchema).mutation(({ ctx, input }) =>
    execute<{ catchUpFrom: string }>(() => catchUpService.markCaughtUp(ctx.user.id, input.workspaceId)),
  ),
});
