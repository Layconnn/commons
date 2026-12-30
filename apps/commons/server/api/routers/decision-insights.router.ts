import {
  decisionGraphInputSchema,
  decisionHealthInputSchema,
  decisionTimelineInputSchema,
} from "@repo/validators/decision-insights";

import { AppError, execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { decisionInsightsService } from "../../services/decision-insights.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Timeline, health and graph (signature depth TDD, APIs; FRD FR-31, FR-33 to
// FR-36). healthForHome takes no input, like home.pulse. Reads only; any
// member of the workspace may view them (FRD, Permissions).
// graph is row 6's (links and the decision graph): it replaces its
// notBuiltYet() with its service call and removes the helper.
function notBuiltYet(): never {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const decisionInsightsRouter = createTRPCRouter({
  timeline: limited("decisionInsights.timeline", 80).input(decisionTimelineInputSchema).query(({ ctx, input }) =>
    execute(() => decisionInsightsService.timeline(ctx.user.id, input)),
  ),
  health: limited("decisionInsights.health", 120).input(decisionHealthInputSchema).query(({ ctx, input }) =>
    execute(() => decisionInsightsService.health(ctx.user.id, input)),
  ),
  graph: limited("decisionInsights.graph", 80).input(decisionGraphInputSchema).query(() => execute(async () => notBuiltYet())),
  healthForHome: limited("decisionInsights.healthForHome", 120).query(({ ctx }) =>
    execute(() => decisionInsightsService.healthForHome(ctx.user.id)),
  ),
});
