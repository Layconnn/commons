import { type AskAnswer, askInputSchema } from "@repo/validators/intelligence";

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

// Ask the workspace (H6 TDD, APIs; FRD FR-25 to FR-31). A mutation: answers
// stay in the tab's session, never in a query a notice could refetch.
// Budget from NFR-9: ask 6 per member per minute.
// Registered by row 1 with final inputs, budgets and output types; row 3
// replaces notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const askRouter = createTRPCRouter({
  ask: limited("ask.ask", RATES.ask).input(askInputSchema).mutation(() => execute<AskAnswer>(notBuiltYet)),
});
