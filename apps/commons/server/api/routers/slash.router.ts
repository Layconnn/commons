import {
  type SlashDecideResult,
  slashDecideInputSchema,
} from "@repo/validators/slash";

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

// Slash commands (real time TDD, APIs; FRD FR-48 to FR-55). Commands run
// through the routers that own each action; only /decide has its own
// procedure. Slash run: 60 per member per minute (NFR-9).
// Registered by row 1 with final inputs, budgets and output types; row 8
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const slashRouter = createTRPCRouter({
  decide: limited("slash.decide", 60).input(slashDecideInputSchema).mutation(() => execute<SlashDecideResult>(notBuiltYet)),
});
