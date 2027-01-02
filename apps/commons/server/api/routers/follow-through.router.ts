import {
  followThroughHistoryInputSchema,
  recordOutcomeInputSchema,
  recordRevisitInputSchema,
} from "@repo/validators/follow-through";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { followThroughService } from "../../services/follow-through.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Revisits and outcome reviews (signature depth TDD, APIs; FRD FR-24, FR-28).
// The owner or a manager records them, checked in the service; recording is
// a create, so it shares the 30 a minute budget (NFR-9).
export const followThroughRouter = createTRPCRouter({
  recordRevisit: limited("followThrough.recordRevisit", 30).input(recordRevisitInputSchema).mutation(({ ctx, input }) =>
    execute(() => followThroughService.recordRevisit(ctx.user.id, input)),
  ),
  recordOutcome: limited("followThrough.recordOutcome", 30).input(recordOutcomeInputSchema).mutation(({ ctx, input }) =>
    execute(() => followThroughService.recordOutcome(ctx.user.id, input)),
  ),
  history: limited("followThrough.history", 120).input(followThroughHistoryInputSchema).query(({ ctx, input }) =>
    execute(() => followThroughService.history(ctx.user.id, input)),
  ),
});
