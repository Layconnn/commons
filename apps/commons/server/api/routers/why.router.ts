import { whyForTaskInputSchema, whyLookupInputSchema } from "@repo/validators/why";

import { RATES } from "../../../lib/work/limits";
import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { whyService } from "../../services/why.service";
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
// link can live in the address and refetch live (github.changed and decision
// notices, lib/live/rules.ts).
export const whyRouter = createTRPCRouter({
  lookup: limited("why.lookup", RATES.whyLookup).input(whyLookupInputSchema).query(({ ctx, input }) => execute(() => whyService.lookup(ctx.user.id, input))),
  forTask: limited("why.forTask", RATES.taskRead).input(whyForTaskInputSchema).query(({ ctx, input }) => execute(() => whyService.forTask(ctx.user.id, input))),
});
