import {
  type BacklinkItem,
  type DecisionCard,
  type DecisionPages,
  type PageDecisionItem,
  type PickTarget,
  pageDecisionInputSchema,
  pageEmbedsInputSchema,
  pagePickTargetsInputSchema,
  pageRefInputSchema,
} from "@repo/validators/page";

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

// Links between pages and records (knowledge TDD, APIs; FRD FR-18, FR-27 to
// FR-33, FR-51). All reads; sources filtered through readablePageFilter.
// Registered by row 1 with final inputs, budgets and output types; row 5
// replaces backlinks, decisionsFrom, forDecision and embeds, row 3 replaces
// pickTargets, and each removes its notBuiltYet() use.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const pageLinkRouter = createTRPCRouter({
  backlinks: limited("pageLink.backlinks", 240).input(pageRefInputSchema).query(() => execute<BacklinkItem[]>(notBuiltYet)),
  decisionsFrom: limited("pageLink.decisionsFrom", 240).input(pageRefInputSchema).query(() => execute<PageDecisionItem[]>(notBuiltYet)),
  forDecision: limited("pageLink.forDecision", 240).input(pageDecisionInputSchema).query(() => execute<DecisionPages>(notBuiltYet)),
  embeds: limited("pageLink.embeds", 240).input(pageEmbedsInputSchema).query(() => execute<DecisionCard[]>(notBuiltYet)),
  pickTargets: limited("pageLink.pickTargets", 240).input(pagePickTargetsInputSchema).query(() => execute<PickTarget[]>(notBuiltYet)),
});
