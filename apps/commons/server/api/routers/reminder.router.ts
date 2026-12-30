import {
  type ReminderItem,
  createReminderInputSchema,
  editReminderInputSchema,
  listRemindersInputSchema,
  reminderRefInputSchema,
  snoozeReminderInputSchema,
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

// Reminders (real time TDD, APIs; FRD FR-45 to FR-47). Schedule and remind:
// 30 per member per minute (NFR-9).
// Registered by row 1 with final inputs, budgets and output types; row 7
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const reminderRouter = createTRPCRouter({
  create: limited("reminder.create", 30).input(createReminderInputSchema).mutation(() => execute<ReminderItem>(notBuiltYet)),
  list: limited("reminder.list", 120).input(listRemindersInputSchema).query(() => execute<ReminderItem[]>(notBuiltYet)),
  edit: limited("reminder.edit", 30).input(editReminderInputSchema).mutation(() => execute<ReminderItem>(notBuiltYet)),
  done: limited("reminder.done", 30).input(reminderRefInputSchema).mutation(() => execute(notBuiltYet)),
  snooze: limited("reminder.snooze", 30).input(snoozeReminderInputSchema).mutation(() => execute<ReminderItem>(notBuiltYet)),
  delete: limited("reminder.delete", 30).input(reminderRefInputSchema).mutation(() => execute(notBuiltYet)),
});
