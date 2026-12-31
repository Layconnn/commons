import {
  type AutomationRunView,
  type AutomationTemplate,
  type AutomationView,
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

// Automations (work TDD, APIs; FRD FR-61 to FR-70). Budget from NFR-9: rule
// changes 30 per member per minute.
// Registered by row 1 with final inputs, budgets and output types; row 9
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

type Ok = { ok: true };

export const automationRouter = createTRPCRouter({
  list: limited("automation.list", RATES.taskRead).input(listAutomationsInputSchema).query(() => execute<AutomationView[]>(notBuiltYet)),
  get: limited("automation.get", RATES.taskRead).input(automationRefInputSchema).query(() => execute<AutomationView>(notBuiltYet)),
  create: limited("automation.change", RATES.ruleChange).input(createAutomationInputSchema).mutation(() => execute<AutomationView>(notBuiltYet)),
  update: limited("automation.change", RATES.ruleChange).input(updateAutomationInputSchema).mutation(() => execute<AutomationView>(notBuiltYet)),
  setEnabled: limited("automation.change", RATES.ruleChange).input(setAutomationEnabledInputSchema).mutation(() => execute<AutomationView>(notBuiltYet)),
  reorder: limited("automation.change", RATES.ruleChange).input(reorderAutomationInputSchema).mutation(() => execute<Ok>(notBuiltYet)),
  delete: limited("automation.change", RATES.ruleChange).input(automationRefInputSchema).mutation(() => execute<Ok>(notBuiltYet)),
  runs: limited("automation.runs", RATES.taskRead).input(automationRunsInputSchema).query(() => execute<AutomationRunView[]>(notBuiltYet)),
  templates: limited("automation.templates", RATES.taskRead).input(automationTemplatesInputSchema).query(() => execute<AutomationTemplate[]>(notBuiltYet)),
});
