import { setTwoStepRuleInputSchema, twoStepRuleInputSchema } from "@repo/validators/enterprise";

import { RATES } from "../../../lib/enterprise/limits";
import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { clientOf } from "../../services/session.service";
import { twoStepRuleService } from "../../two-step/rule.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

const contextOf = (ctx: { requestId: string; headers: Headers; ip: string | null }) => ({ requestId: ctx.requestId, client: { device: clientOf(ctx.headers).device, ip: ctx.ip } });

// Required two-step (H7 TDD; FRD FR-81, FR-87). get and set are the owner's
// alone; people answers the Owner and Admins.
export const twoStepRuleRouter = createTRPCRouter({
  get: limited("twoStepRule.get", RATES.read).input(twoStepRuleInputSchema)
    .query(({ ctx, input }) => execute(() => twoStepRuleService.get(ctx.user.id, input.workspaceId, contextOf(ctx)))),
  set: limited("twoStepRule.set", RATES.twoStepRule).input(setTwoStepRuleInputSchema)
    .mutation(({ ctx, input }) => execute(() => twoStepRuleService.set(ctx.user.id, input, contextOf(ctx)))),
  people: limited("twoStepRule.people", RATES.read).input(twoStepRuleInputSchema)
    .query(({ ctx, input }) => execute(() => twoStepRuleService.people(ctx.user.id, input.workspaceId))),
});
