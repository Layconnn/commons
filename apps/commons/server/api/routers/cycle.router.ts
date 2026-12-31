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

// Cycles (work TDD, APIs; FRD FR-38 to FR-46). Budget from NFR-9: cycle
// settings 10 per member per minute.
// Registered by row 1 with final inputs, budgets and output types; row 6
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const cycleRouter = createTRPCRouter({
  settings: limited("cycle.settings", RATES.taskRead).input(cycleSettingsInputSchema).query(() => execute<CycleSettings>(notBuiltYet)),
  updateSettings: limited("cycle.updateSettings", RATES.cycleSettings).input(updateCycleSettingsInputSchema).mutation(() => execute<CycleSettings>(notBuiltYet)),
  list: limited("cycle.list", RATES.taskRead).input(listCyclesInputSchema).query(() => execute<CycleList>(notBuiltYet)),
  get: limited("cycle.get", RATES.taskRead).input(cycleRefInputSchema).query(() => execute<CycleDetail>(notBuiltYet)),
  report: limited("cycle.report", RATES.taskRead).input(cycleRefInputSchema).query(() => execute<CycleReport>(notBuiltYet)),
  trend: limited("cycle.trend", RATES.taskRead).input(cycleTrendInputSchema).query(() => execute<CycleTrendPoint[]>(notBuiltYet)),
});
