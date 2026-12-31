import {
  type CycleDetail,
  type CycleList,
  type CycleReport,
  type CycleSettings,
  type CycleTrendPoint,
  cycleRefInputSchema,
  cycleSettingsInputSchema,
  cycleTrendInputSchema,
  listCyclesInputSchema,
  updateCycleSettingsInputSchema,
} from "@repo/validators/cycle";

import { RATES } from "../../../lib/work/limits";
import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { cycleService } from "../../services/cycle.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Cycles (work TDD, APIs; FRD FR-38 to FR-46). Budget from NFR-9: cycle
// settings 10 per member per minute. Members read; managers change
// settings (cycleService checks).
export const cycleRouter = createTRPCRouter({
  settings: limited("cycle.settings", RATES.taskRead).input(cycleSettingsInputSchema)
    .query(({ ctx, input }) => execute<CycleSettings>(() => cycleService.settings(ctx.user.id, input.workspaceId))),
  updateSettings: limited("cycle.updateSettings", RATES.cycleSettings).input(updateCycleSettingsInputSchema)
    .mutation(({ ctx, input }) => execute<CycleSettings>(() => cycleService.updateSettings(ctx.user.id, input))),
  list: limited("cycle.list", RATES.taskRead).input(listCyclesInputSchema)
    .query(({ ctx, input }) => execute<CycleList>(() => cycleService.list(ctx.user.id, input.workspaceId))),
  get: limited("cycle.get", RATES.taskRead).input(cycleRefInputSchema)
    .query(({ ctx, input }) => execute<CycleDetail>(() => cycleService.get(ctx.user.id, input.workspaceId, input.number))),
  report: limited("cycle.report", RATES.taskRead).input(cycleRefInputSchema)
    .query(({ ctx, input }) => execute<CycleReport>(() => cycleService.report(ctx.user.id, input.workspaceId, input.number))),
  trend: limited("cycle.trend", RATES.taskRead).input(cycleTrendInputSchema)
    .query(({ ctx, input }) => execute<CycleTrendPoint[]>(() => cycleService.trend(ctx.user.id, input.workspaceId))),
});
