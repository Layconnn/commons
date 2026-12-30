import {
  type SlashDecideResult,
  slashDecideInputSchema,
} from "@repo/validators/slash";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { slashService } from "../../services/slash.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Slash commands (real time TDD, APIs; FRD FR-48 to FR-55). Commands run
// through the routers that own each action; only /decide has its own
// procedure. Slash run: 60 per member per minute (NFR-9).
export const slashRouter = createTRPCRouter({
  decide: limited("slash.decide", 60).input(slashDecideInputSchema).mutation(({ ctx, input }) =>
    execute<SlashDecideResult>(() => slashService.decide(ctx.user.id, input))),
});
