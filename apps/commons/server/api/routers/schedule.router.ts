import {
  createScheduledInputSchema,
  editScheduledInputSchema,
  listScheduledInputSchema,
  scheduledRefInputSchema,
} from "@repo/validators/scheduling";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { scheduleService } from "../../services/schedule.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Send later (real time TDD, APIs; FRD FR-41 to FR-44). Schedule and remind:
// 30 per member per minute (NFR-9). Every procedure acts on the caller's own
// scheduled messages only.
export const scheduleRouter = createTRPCRouter({
  create: limited("schedule.create", 30).input(createScheduledInputSchema).mutation(({ ctx, input }) =>
    execute(() => scheduleService.create(ctx.user.id, input, { requestId: ctx.requestId })),
  ),
  list: limited("schedule.list", 120).input(listScheduledInputSchema).query(({ ctx, input }) =>
    execute(() => scheduleService.list(ctx.user.id, input)),
  ),
  edit: limited("schedule.edit", 30).input(editScheduledInputSchema).mutation(({ ctx, input }) =>
    execute(() => scheduleService.edit(ctx.user.id, input)),
  ),
  sendNow: limited("schedule.sendNow", 30).input(scheduledRefInputSchema).mutation(({ ctx, input }) =>
    execute(() => scheduleService.sendNow(ctx.user.id, input)),
  ),
  cancel: limited("schedule.cancel", 30).input(scheduledRefInputSchema).mutation(({ ctx, input }) =>
    execute(() => scheduleService.cancel(ctx.user.id, input)),
  ),
  count: limited("schedule.count", 240).query(({ ctx }) =>
    execute(() => scheduleService.count(ctx.user.id)),
  ),
});
