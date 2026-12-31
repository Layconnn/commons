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
import { pageLinkService } from "../../services/page-link.service";
import { pagePickService } from "../../services/page-pick.service";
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
// filled backlinks, decisionsFrom, forDecision and embeds; row 3 replaces
// pickTargets and removes its notBuiltYet() use.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const pageLinkRouter = createTRPCRouter({
  backlinks: limited("pageLink.backlinks", 240).input(pageRefInputSchema).query(({ ctx, input }) => execute<BacklinkItem[]>(() => pageLinkService.backlinks(ctx.user.id, input))),
  decisionsFrom: limited("pageLink.decisionsFrom", 240).input(pageRefInputSchema).query(({ ctx, input }) => execute<PageDecisionItem[]>(() => pageLinkService.decisionsFrom(ctx.user.id, input))),
  forDecision: limited("pageLink.forDecision", 240).input(pageDecisionInputSchema).query(({ ctx, input }) => execute<DecisionPages>(() => pageLinkService.forDecision(ctx.user.id, input))),
  embeds: limited("pageLink.embeds", 240).input(pageEmbedsInputSchema).query(({ ctx, input }) => execute<DecisionCard[]>(() => pageLinkService.embeds(ctx.user.id, input))),
  pickTargets: limited("pageLink.pickTargets", 240).input(pagePickTargetsInputSchema).query(({ ctx, input }) => execute<PickTarget[]>(() => pagePickService.pickTargets(ctx.user.id, input))),
});
