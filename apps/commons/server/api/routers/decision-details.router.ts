import {
  setAssumptionsInputSchema,
  setBadgesInputSchema,
  setDatesInputSchema,
  setOwnerInputSchema,
  setTeamInputSchema,
} from "@repo/validators/decision";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { refusePremiseFields } from "../../premises/writing";
import { decisionDetailsService } from "../../services/decision-details.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// A decision's details (signature depth TDD, APIs): stewards only, checked in
// the service. Edits share the 60 a minute budget (NFR-9).
export const decisionDetailsRouter = createTRPCRouter({
  setAssumptions: limited("decisionDetails.setAssumptions", 60).input(setAssumptionsInputSchema).mutation(({ ctx, input }) =>
    execute(async () => { refusePremiseFields(input); return decisionDetailsService.setAssumptions(ctx.user.id, input); }),
  ),
  setOwner: limited("decisionDetails.setOwner", 60).input(setOwnerInputSchema).mutation(({ ctx, input }) =>
    execute(() => decisionDetailsService.setOwner(ctx.user.id, input)),
  ),
  setTeam: limited("decisionDetails.setTeam", 60).input(setTeamInputSchema).mutation(({ ctx, input }) =>
    execute(() => decisionDetailsService.setTeam(ctx.user.id, input)),
  ),
  setDates: limited("decisionDetails.setDates", 60).input(setDatesInputSchema).mutation(({ ctx, input }) =>
    execute(() => decisionDetailsService.setDates(ctx.user.id, input)),
  ),
  setBadges: limited("decisionDetails.setBadges", 60).input(setBadgesInputSchema).mutation(({ ctx, input }) =>
    execute(() => decisionDetailsService.setBadges(ctx.user.id, input)),
  ),
});
