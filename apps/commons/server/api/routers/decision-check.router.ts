import {
  type CheckDraftResult,
  type DecisionChecksView,
  type SimilarDecision,
  checkDecisionInputSchema,
  checkDraftInputSchema,
  dismissCheckInputSchema,
  listChecksInputSchema,
  similarDecisionsInputSchema,
} from "@repo/validators/intelligence";

import { RATES } from "../../../lib/ai/limits";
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

// Duplicate and contradiction checks (H6 TDD, APIs; FRD FR-36 to FR-42).
// similar uses no AI and works when AI is off; list reads stored results, so
// live notices refetch it without a model call. A check dialog's choice is
// applied by the decision services through afterDecisionChecked
// (server/intelligence/check-store.ts), not by a procedure here.
// Budgets from NFR-9: check 10, similar decisions 120 per member per minute.
// Registered by row 1 with final inputs, budgets and output types; row 6
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const decisionCheckRouter = createTRPCRouter({
  similar: limited("decisionCheck.similar", RATES.similar).input(similarDecisionsInputSchema).query(() => execute<SimilarDecision[]>(notBuiltYet)),
  checkDraft: limited("decisionCheck.checkDraft", RATES.check).input(checkDraftInputSchema).mutation(() => execute<CheckDraftResult>(notBuiltYet)),
  checkDecision: limited("decisionCheck.checkDecision", RATES.check).input(checkDecisionInputSchema).mutation(() => execute<DecisionChecksView>(notBuiltYet)),
  list: limited("decisionCheck.list", RATES.read).input(listChecksInputSchema).query(() => execute<DecisionChecksView>(notBuiltYet)),
  dismiss: limited("decisionCheck.dismiss", RATES.check).input(dismissCheckInputSchema).mutation(() => execute<DecisionChecksView>(notBuiltYet)),
});
