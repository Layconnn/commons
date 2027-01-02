import {
  checkDecisionInputSchema,
  checkDraftInputSchema,
  dismissCheckInputSchema,
  listChecksInputSchema,
  similarDecisionsInputSchema,
} from "@repo/validators/intelligence";

import { RATES } from "../../../lib/ai/limits";
import { execute } from "../../errors/app-error";
import { decisionCheckService } from "../../intelligence/check.service";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Duplicate and contradiction checks (H6 TDD, APIs; FRD FR-36 to FR-42).
// similar uses no AI and works when AI is off; list reads stored results, so
// live notices refetch it without a model call. A check dialog's choice is
// applied by the decision services through afterDecisionChecked
// (server/intelligence/check-store.ts), not by a procedure here.
// Budgets from NFR-9: check 10, similar decisions 120 per member per minute.
export const decisionCheckRouter = createTRPCRouter({
  similar: limited("decisionCheck.similar", RATES.similar).input(similarDecisionsInputSchema).query(({ ctx, input }) =>
    execute(() => decisionCheckService.similar(ctx.user.id, input))),
  checkDraft: limited("decisionCheck.checkDraft", RATES.check).input(checkDraftInputSchema).mutation(({ ctx, input }) =>
    execute(() => decisionCheckService.checkDraft(ctx.user.id, input))),
  checkDecision: limited("decisionCheck.checkDecision", RATES.check).input(checkDecisionInputSchema).mutation(({ ctx, input }) =>
    execute(() => decisionCheckService.checkDecision(ctx.user.id, input))),
  list: limited("decisionCheck.list", RATES.read).input(listChecksInputSchema).query(({ ctx, input }) =>
    execute(() => decisionCheckService.list(ctx.user.id, input))),
  dismiss: limited("decisionCheck.dismiss", RATES.check).input(dismissCheckInputSchema).mutation(({ ctx, input }) =>
    execute(() => decisionCheckService.dismiss(ctx.user.id, input))),
});
