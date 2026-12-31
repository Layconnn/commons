import {
  type AiSettingsView,
  type UsageSummary,
  aiFeedbackInputSchema,
  aiUsageInputSchema,
  intelligenceSettingsInputSchema,
  intelligenceStateInputSchema,
  intelligenceTouchInputSchema,
  setAiEnabledInputSchema,
} from "@repo/validators/intelligence";

import { RATES } from "../../../lib/ai/limits";
import { aiStateView } from "../../ai/state";
import { touchVisit } from "../../ai/visits";
import { prismaTx } from "../../db/prisma";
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

// Intelligence: availability, visits, the workspace switch, usage and
// feedback (H6 TDD, APIs; FRD FR-1 to FR-9, FR-17, FR-49). Budgets from
// NFR-9 (RATES in lib/ai/limits.ts). state and touch are complete in row 1;
// row 2 replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export type AiFeedbackResult = { rating: "HELPFUL" | "NOT_HELPFUL"; reason: "WRONG" | "MISSING_SOURCE" | "NOT_USEFUL" | "OTHER" | null };

export const intelligenceRouter = createTRPCRouter({
  // FR-1: the state of every AI entry point in the workspace, and the requests left today.
  state: limited("intelligence.state", RATES.state).input(intelligenceStateInputSchema).query(({ ctx, input }) =>
    execute(() => aiStateView(ctx.user.id, input.workspaceId)),
  ),
  // FR-17: a visible workspace page; written at most every 5 minutes.
  touch: limited("intelligence.touch", RATES.touch).input(intelligenceTouchInputSchema).mutation(({ ctx, input }) =>
    execute(async () => {
      const visit = await touchVisit(prismaTx, ctx.user.id, input.workspaceId);
      return { moved: visit.moved, catchUpFrom: visit.catchUpFrom?.toISOString() ?? null };
    }),
  ),
  settings: limited("intelligence.settings", RATES.read).input(intelligenceSettingsInputSchema).query(() => execute<AiSettingsView>(notBuiltYet)),
  setEnabled: limited("intelligence.setEnabled", RATES.settings).input(setAiEnabledInputSchema).mutation(() => execute<AiSettingsView>(notBuiltYet)),
  usage: limited("intelligence.usage", RATES.read).input(aiUsageInputSchema).query(() => execute<UsageSummary>(notBuiltYet)),
  feedback: limited("intelligence.feedback", RATES.feedback).input(aiFeedbackInputSchema).mutation(() => execute<AiFeedbackResult>(notBuiltYet)),
});
