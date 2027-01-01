import {
  premiseByNumberInputSchema,
  premiseUseTargetsInputSchema,
  searchPremisesInputSchema,
} from "@repo/validators/premise";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard, createRateLimitGuardByKey, UNKNOWN_CLIENT } from "../../middleware/rateLimit";
import { premiseByNumber, useTargets } from "../../premises/public";
import { searchPremises } from "../../premises/register";
import { createTRPCRouter, protectedProcedure, publicProcedure } from "../trpc";

// The register (Public Premises TDD, APIs). search and byNumber need no
// account and show published premises only, so they are limited by address.
// A draft and a number nobody has used give the same answer.
function publicLimited(routeKey: string, limit: number) {
  const guard = createRateLimitGuardByKey({ routeKey, limit, windowSeconds: 60 });
  return publicProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.ip ?? UNKNOWN_CLIENT, ctx.requestId);
    return next();
  });
}
const useTargetsGuard = createRateLimitGuard({ routeKey: "premise.useTargets", limit: 60, windowSeconds: 60 });

export const premiseRouter = createTRPCRouter({
  search: publicLimited("premise.search", 60).input(searchPremisesInputSchema).query(({ input }) => execute(() => searchPremises(input))),
  byNumber: publicLimited("premise.byNumber", 60).input(premiseByNumberInputSchema).query(({ input }) => execute(() => premiseByNumber(input.number))),
  // The person's own open decisions in workspaces where they can edit (FR-7).
  useTargets: protectedProcedure.use(async ({ ctx, next }) => {
    await useTargetsGuard(ctx.user.id, ctx.requestId);
    return next();
  }).input(premiseUseTargetsInputSchema).query(({ ctx, input }) => execute(() => useTargets(ctx.user.id, input))),
});
