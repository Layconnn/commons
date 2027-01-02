import {
  type TaskCommentView,
  createTaskCommentInputSchema,
  deleteTaskCommentInputSchema,
  editTaskCommentInputSchema,
  listTaskCommentsInputSchema,
} from "@repo/validators/task";

import { RATES } from "../../../lib/work/limits";
import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { taskCommentService } from "../../services/task-comment.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Task comments (work TDD, APIs; FRD FR-14 to FR-16). Budget from NFR-9:
// comment 60 per member per minute. Reading shares the task read budget.
export const taskCommentRouter = createTRPCRouter({
  list: limited("taskComment.list", RATES.taskRead).input(listTaskCommentsInputSchema).query(({ ctx, input }) => execute<TaskCommentView[]>(() => taskCommentService.list(ctx.user.id, input))),
  create: limited("taskComment.create", RATES.comment).input(createTaskCommentInputSchema).mutation(({ ctx, input }) => execute<TaskCommentView>(() => taskCommentService.create(ctx.user.id, input, { requestId: ctx.requestId }))),
  edit: limited("taskComment.edit", RATES.comment).input(editTaskCommentInputSchema).mutation(({ ctx, input }) => execute<TaskCommentView>(() => taskCommentService.edit(ctx.user.id, input, { requestId: ctx.requestId }))),
  delete: limited("taskComment.delete", RATES.comment).input(deleteTaskCommentInputSchema).mutation(({ ctx, input }) => execute<{ ok: true }>(() => taskCommentService.delete(ctx.user.id, input))),
});
