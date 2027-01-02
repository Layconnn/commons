import {
  createReminderInputSchema,
  editReminderInputSchema,
  listRemindersInputSchema,
  reminderRefInputSchema,
  snoozeReminderInputSchema,
} from "@repo/validators/scheduling";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { reminderService } from "../../services/reminder.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Reminders (real time TDD, APIs; FRD FR-45 to FR-47). Schedule and remind:
// 30 per member per minute (NFR-9). Every procedure acts on the caller's own
// reminders only.
export const reminderRouter = createTRPCRouter({
  create: limited("reminder.create", 30).input(createReminderInputSchema).mutation(({ ctx, input }) =>
    execute(() => reminderService.create(ctx.user.id, input, { requestId: ctx.requestId })),
  ),
  list: limited("reminder.list", 120).input(listRemindersInputSchema).query(({ ctx, input }) =>
    execute(() => reminderService.list(ctx.user.id, input)),
  ),
  edit: limited("reminder.edit", 30).input(editReminderInputSchema).mutation(({ ctx, input }) =>
    execute(() => reminderService.edit(ctx.user.id, input)),
  ),
  done: limited("reminder.done", 30).input(reminderRefInputSchema).mutation(({ ctx, input }) =>
    execute(() => reminderService.done(ctx.user.id, input)),
  ),
  snooze: limited("reminder.snooze", 30).input(snoozeReminderInputSchema).mutation(({ ctx, input }) =>
    execute(() => reminderService.snooze(ctx.user.id, input)),
  ),
  delete: limited("reminder.delete", 30).input(reminderRefInputSchema).mutation(({ ctx, input }) =>
    execute(() => reminderService.delete(ctx.user.id, input)),
  ),
});
