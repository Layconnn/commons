import { askInputSchema } from "@repo/validators/intelligence";

import { RATES } from "../../../lib/ai/limits";
import { execute } from "../../errors/app-error";
import { askService } from "../../intelligence/ask.service";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Ask the workspace (H6 TDD, APIs; FRD FR-25 to FR-31). A mutation: answers
// stay in the tab's session, never in a query a notice could refetch.
// Budget from NFR-9: ask 6 per member per minute, on top of the AI quotas.
export const askRouter = createTRPCRouter({
  ask: limited("ask.ask", RATES.ask).input(askInputSchema).mutation(({ ctx, input }) =>
    execute(() => askService.ask(ctx.user.id, input)),
  ),
});
