import {
  type TaskCommentView,
  createTaskCommentInputSchema,
  deleteTaskCommentInputSchema,
  editTaskCommentInputSchema,
  listTaskCommentsInputSchema,
} from "@repo/validators/task";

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

// Task comments (work TDD, APIs; FRD FR-14 to FR-16). Budget from NFR-9:
// comment 60 per member per minute.
// Registered by row 1 with final inputs, budgets and output types; row 3
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

type Ok = { ok: true };

export const taskCommentRouter = createTRPCRouter({
  list: limited("taskComment.list", RATES.taskRead).input(listTaskCommentsInputSchema).query(() => execute<TaskCommentView[]>(notBuiltYet)),
  create: limited("taskComment.create", RATES.comment).input(createTaskCommentInputSchema).mutation(() => execute<TaskCommentView>(notBuiltYet)),
  edit: limited("taskComment.edit", RATES.comment).input(editTaskCommentInputSchema).mutation(() => execute<TaskCommentView>(notBuiltYet)),
  delete: limited("taskComment.delete", RATES.comment).input(deleteTaskCommentInputSchema).mutation(() => execute<Ok>(notBuiltYet)),
});
