import {
  followThroughHistoryInputSchema,
  recordOutcomeInputSchema,
  recordRevisitInputSchema,
} from "@repo/validators/follow-through";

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

// Revisits and outcome reviews (signature depth TDD, APIs; FRD FR-24, FR-28).
// Registered by row 1 with final inputs and budgets; row 5 replaces each
// notBuiltYet() with its service call and removes the helper.
function notBuiltYet(): never {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const followThroughRouter = createTRPCRouter({
  recordRevisit: limited("followThrough.recordRevisit", 30).input(recordRevisitInputSchema).mutation(() => execute(async () => notBuiltYet())),
  recordOutcome: limited("followThrough.recordOutcome", 30).input(recordOutcomeInputSchema).mutation(() => execute(async () => notBuiltYet())),
  history: limited("followThrough.history", 120).input(followThroughHistoryInputSchema).query(() => execute(async () => notBuiltYet())),
});
