import { type DraftResult, draftCreateInputSchema } from "@repo/validators/intelligence";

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

// Draft a decision (H6 TDD, APIs; FRD FR-32 to FR-35). Returns the draft, its
// sources and the draft token decision.create verifies (server/ai/draft-token.ts).
// Budget from NFR-9: draft 6 per member per minute.
// Registered by row 1 with final inputs, budgets and output types; row 5
// replaces notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const draftRouter = createTRPCRouter({
  create: limited("draft.create", RATES.draft).input(draftCreateInputSchema).mutation(() => execute<DraftResult>(notBuiltYet)),
});
