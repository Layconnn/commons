import {
  type ScheduledItem,
  createScheduledInputSchema,
  editScheduledInputSchema,
  listScheduledInputSchema,
  scheduledRefInputSchema,
} from "@repo/validators/scheduling";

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

// Send later (real time TDD, APIs; FRD FR-41 to FR-44). Schedule and remind:
// 30 per member per minute (NFR-9).
// Registered by row 1 with final inputs, budgets and output types; row 7
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const scheduleRouter = createTRPCRouter({
  create: limited("schedule.create", 30).input(createScheduledInputSchema).mutation(() => execute<ScheduledItem>(notBuiltYet)),
  list: limited("schedule.list", 120).input(listScheduledInputSchema).query(() => execute<ScheduledItem[]>(notBuiltYet)),
  edit: limited("schedule.edit", 30).input(editScheduledInputSchema).mutation(() => execute<ScheduledItem>(notBuiltYet)),
  sendNow: limited("schedule.sendNow", 30).input(scheduledRefInputSchema).mutation(() => execute(notBuiltYet)),
  cancel: limited("schedule.cancel", 30).input(scheduledRefInputSchema).mutation(() => execute(notBuiltYet)),
  count: limited("schedule.count", 240).query(() => execute<{ pending: number; failed: number }>(notBuiltYet)),
});
