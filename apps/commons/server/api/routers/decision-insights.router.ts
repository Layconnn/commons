import {
  decisionGraphInputSchema,
  decisionHealthInputSchema,
  decisionTimelineInputSchema,
} from "@repo/validators/decision-insights";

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

// Timeline, health and graph (signature depth TDD, APIs; FRD FR-31, FR-33 to
// FR-36). healthForHome takes no input, like home.pulse.
// Registered by row 1 with final inputs and budgets; row 7 replaces each
// notBuiltYet() with its service call and removes the helper.
function notBuiltYet(): never {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const decisionInsightsRouter = createTRPCRouter({
  timeline: limited("decisionInsights.timeline", 80).input(decisionTimelineInputSchema).query(() => execute(async () => notBuiltYet())),
  health: limited("decisionInsights.health", 120).input(decisionHealthInputSchema).query(() => execute(async () => notBuiltYet())),
  graph: limited("decisionInsights.graph", 80).input(decisionGraphInputSchema).query(() => execute(async () => notBuiltYet())),
  healthForHome: limited("decisionInsights.healthForHome", 120).query(() => execute(async () => notBuiltYet())),
});
