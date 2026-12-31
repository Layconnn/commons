import { type PageVerification, pageRefInputSchema, verifyPageInputSchema } from "@repo/validators/page";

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

// Verified pages (knowledge TDD, APIs; FRD FR-59 to FR-63). Budget from
// NFR-9: verify 30 per member per minute.
// Registered by row 1 with final inputs, budgets and output types; row 10
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const pageVerifyRouter = createTRPCRouter({
  verify: limited("pageVerify.verify", 30).input(verifyPageInputSchema).mutation(() => execute<PageVerification>(notBuiltYet)),
  remove: limited("pageVerify.verify", 30).input(pageRefInputSchema).mutation(() => execute<{ ok: true }>(notBuiltYet)),
});
