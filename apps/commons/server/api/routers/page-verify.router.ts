import { pageRefInputSchema, verifyPageInputSchema } from "@repo/validators/page";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { pageVerifyService } from "../../services/page-verify.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Verified pages (knowledge TDD, APIs; FRD FR-59 to FR-63). Budget from
// NFR-9: verify 30 per member per minute, shared by verify and remove.
export const pageVerifyRouter = createTRPCRouter({
  verify: limited("pageVerify.verify", 30).input(verifyPageInputSchema).mutation(({ ctx, input }) =>
    execute(() => pageVerifyService.verify(ctx.user.id, input)),
  ),
  remove: limited("pageVerify.verify", 30).input(pageRefInputSchema).mutation(({ ctx, input }) =>
    execute(() => pageVerifyService.remove(ctx.user.id, input)),
  ),
});
