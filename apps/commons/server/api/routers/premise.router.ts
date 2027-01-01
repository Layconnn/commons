import {
  premiseByNumberInputSchema,
  premiseUseTargetsInputSchema,
  searchPremisesInputSchema,
  type PremiseUseTargetPage,
  type PublicPremise,
  type PublicPremisePage,
} from "@repo/validators/premise";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard, createRateLimitGuardByKey, UNKNOWN_CLIENT } from "../../middleware/rateLimit";
import { searchPremises } from "../../premises/register";
import { premisesNotBuiltYet } from "../../premises/writing";
import { createTRPCRouter, protectedProcedure, publicProcedure } from "../trpc";

// The register (Public Premises TDD, APIs). search and byNumber need no
// account and show published premises only, so they are limited by address.
// Registered by row A4 with final inputs, budgets and output types. search
// answers since row A13b, which links reasons with it; row A7 replaces the
// other two.
function publicLimited(routeKey: string, limit: number) {
  const guard = createRateLimitGuardByKey({ routeKey, limit, windowSeconds: 60 });
  return publicProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.ip ?? UNKNOWN_CLIENT, ctx.requestId);
    return next();
  });
}
const useTargetsGuard = createRateLimitGuard({ routeKey: "premise.useTargets", limit: 60, windowSeconds: 60 });

export const premiseRouter = createTRPCRouter({
  search: publicLimited("premise.search", 60).input(searchPremisesInputSchema).query(({ input }) => execute<PublicPremisePage>(() => searchPremises(input))),
  byNumber: publicLimited("premise.byNumber", 60).input(premiseByNumberInputSchema).query(() => execute<PublicPremise>(premisesNotBuiltYet)),
  // The person's own open decisions in workspaces where they can edit (FR-7).
  useTargets: protectedProcedure.use(async ({ ctx, next }) => {
    await useTargetsGuard(ctx.user.id, ctx.requestId);
    return next();
  }).input(premiseUseTargetsInputSchema).query(() => execute<PremiseUseTargetPage>(premisesNotBuiltYet)),
});
