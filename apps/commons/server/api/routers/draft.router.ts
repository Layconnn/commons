import { draftCreateInputSchema } from "@repo/validators/intelligence";

import { RATES } from "../../../lib/ai/limits";
import { execute } from "../../errors/app-error";
import { draftService } from "../../intelligence/draft.service";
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
// sources, where Use this draft opens, and the draft token decision.create
// verifies (server/ai/draft-token.ts). Budget from NFR-9: draft 6 per member
// per minute. A mutation: it spends an AI request, and no live notice calls it.
export const draftRouter = createTRPCRouter({
  create: limited("draft.create", RATES.draft).input(draftCreateInputSchema).mutation(({ ctx, input }) =>
    execute(() => draftService.create(ctx.user.id, input)),
  ),
});
