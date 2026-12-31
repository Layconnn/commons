import { type WhyChain, type WhyResult, whyForTaskInputSchema, whyLookupInputSchema } from "@repo/validators/why";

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

// "Why is this here?" (work TDD, APIs; FRD FR-56 to FR-58). Budget from
// NFR-9: why lookup 60 per member per minute. lookup is a query, so a pasted
// link can live in the address and refetch live.
// Registered by row 1 with final inputs, budgets and output types; row 8
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const whyRouter = createTRPCRouter({
  lookup: limited("why.lookup", RATES.whyLookup).input(whyLookupInputSchema).query(() => execute<WhyResult>(notBuiltYet)),
  forTask: limited("why.forTask", RATES.taskRead).input(whyForTaskInputSchema).query(() => execute<WhyChain>(notBuiltYet)),
});
