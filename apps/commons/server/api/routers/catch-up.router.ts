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

// Catch me up (H6 TDD, APIs; FRD FR-17 to FR-24). Queries never call the
// model: brief is the only procedure that does; cachedBrief reads it back, so
// live notices can refetch it freely. Budgets from NFR-9.
// Registered by row 1 with final inputs, budgets and output types; row 4
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const catchUpRouter = createTRPCRouter({
  homeCards: limited("catchUp.homeCards", RATES.read).input(catchUpHomeCardsInputSchema).query(() => execute<CatchUpHomeCard[]>(notBuiltYet)),
  changes: limited("catchUp.changes", RATES.changes).input(catchUpChangesInputSchema).query(() => execute<CatchUpChanges>(notBuiltYet)),
  cachedBrief: limited("catchUp.cachedBrief", RATES.read).input(catchUpCachedBriefInputSchema).query(() => execute<CachedBriefView>(notBuiltYet)),
  brief: limited("catchUp.brief", RATES.brief).input(catchUpBriefInputSchema).mutation(() => execute<BriefResult>(notBuiltYet)),
  markCaughtUp: limited("catchUp.markCaughtUp", RATES.markCaughtUp).input(markCaughtUpInputSchema).mutation(() => execute<{ catchUpFrom: string }>(notBuiltYet)),
});
