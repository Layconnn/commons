import {
  automationRefInputSchema,
  automationRunsInputSchema,
  automationTemplatesInputSchema,
  createAutomationInputSchema,
  listAutomationsInputSchema,
  reorderAutomationInputSchema,
  setAutomationEnabledInputSchema,
  updateAutomationInputSchema,
} from "@repo/validators/automation";

import { RATES } from "../../../lib/work/limits";
import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { automationService } from "../../services/automation.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Automations (work TDD, APIs; FRD FR-61 to FR-70). Budget from NFR-9: rule
// changes 30 per member per minute. Every member reads rules, logs and
// templates; managers change rules (automation.service.ts).
export const automationRouter = createTRPCRouter({
  list: limited("automation.list", RATES.taskRead).input(listAutomationsInputSchema).query(({ ctx, input }) => execute(() => automationService.list(ctx.user.id, input))),
  get: limited("automation.get", RATES.taskRead).input(automationRefInputSchema).query(({ ctx, input }) => execute(() => automationService.get(ctx.user.id, input))),
  create: limited("automation.change", RATES.ruleChange).input(createAutomationInputSchema).mutation(({ ctx, input }) => execute(() => automationService.create(ctx.user.id, input))),
  update: limited("automation.change", RATES.ruleChange).input(updateAutomationInputSchema).mutation(({ ctx, input }) => execute(() => automationService.update(ctx.user.id, input))),
  setEnabled: limited("automation.change", RATES.ruleChange).input(setAutomationEnabledInputSchema).mutation(({ ctx, input }) => execute(() => automationService.setEnabled(ctx.user.id, input))),
  reorder: limited("automation.change", RATES.ruleChange).input(reorderAutomationInputSchema).mutation(({ ctx, input }) => execute(() => automationService.reorder(ctx.user.id, input))),
  delete: limited("automation.change", RATES.ruleChange).input(automationRefInputSchema).mutation(({ ctx, input }) => execute(() => automationService.delete(ctx.user.id, input))),
  runs: limited("automation.runs", RATES.taskRead).input(automationRunsInputSchema).query(({ ctx, input }) => execute(() => automationService.runs(ctx.user.id, input))),
  templates: limited("automation.templates", RATES.taskRead).input(automationTemplatesInputSchema).query(({ ctx, input }) => execute(() => automationService.templates(ctx.user.id, input))),
});
