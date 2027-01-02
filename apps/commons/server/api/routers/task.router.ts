import {
  type TaskHistoryItem,
  bulkUpdateTasksInputSchema,
  createTaskInputSchema,
  deleteTaskInputSchema,
  listTasksInputSchema,
  moveTaskInputSchema,
  myTasksInputSchema,
  setTaskPrefixInputSchema,
  taskBoardInputSchema,
  taskDecisionOptionsInputSchema,
  taskHistoryInputSchema,
  taskPrefixInputSchema,
  taskRefInputSchema,
  updateTaskInputSchema,
} from "@repo/validators/task";

import { RATES } from "../../../lib/work/limits";
import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { taskBoardService } from "../../services/task-board.service";
import { taskHistoryService } from "../../services/task-history.service";
import { taskService } from "../../services/task.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Tasks (work TDD, APIs; FRD FR-1 to FR-13, FR-35 to FR-37). Budgets from
// NFR-9: task create 60, task update 240, task move 240, bulk update 20, task
// delete 30 per member per minute. Row 2 fills the task service's
// procedures; row 3 history; row 5 move and board.

export const taskRouter = createTRPCRouter({
  create: limited("task.create", RATES.taskCreate).input(createTaskInputSchema).mutation(({ ctx, input }) =>
    execute(() => taskService.create(ctx.user.id, input, { requestId: ctx.requestId }))),
  update: limited("task.update", RATES.taskUpdate).input(updateTaskInputSchema).mutation(({ ctx, input }) =>
    execute(() => taskService.update(ctx.user.id, input, { requestId: ctx.requestId }))),
  move: limited("task.move", RATES.taskMove).input(moveTaskInputSchema).mutation(({ ctx, input }) => execute(() => taskBoardService.move(ctx.user.id, input))),
  bulkUpdate: limited("task.bulkUpdate", RATES.taskBulk).input(bulkUpdateTasksInputSchema).mutation(({ ctx, input }) =>
    execute(() => taskService.bulkUpdate(ctx.user.id, input))),
  delete: limited("task.delete", RATES.taskDelete).input(deleteTaskInputSchema).mutation(({ ctx, input }) =>
    execute(() => taskService.delete(ctx.user.id, input))),
  get: limited("task.get", RATES.taskRead).input(taskRefInputSchema).query(({ ctx, input }) =>
    execute(() => taskService.get(ctx.user.id, input))),
  list: limited("task.list", RATES.taskRead).input(listTasksInputSchema).query(({ ctx, input }) =>
    execute(() => taskService.list(ctx.user.id, input))),
  board: limited("task.board", RATES.taskRead).input(taskBoardInputSchema).query(({ ctx, input }) => execute(() => taskBoardService.board(ctx.user.id, input))),
  mine: limited("task.mine", RATES.taskRead).input(myTasksInputSchema).query(({ ctx, input }) =>
    execute(() => taskService.mine(ctx.user.id, input))),
  history: limited("task.history", RATES.taskRead).input(taskHistoryInputSchema).query(({ ctx, input }) => execute<{ items: TaskHistoryItem[]; nextCursor: string | null }>(() => taskHistoryService.history(ctx.user.id, input))),
  setPrefix: limited("task.setPrefix", RATES.taskUpdate).input(setTaskPrefixInputSchema).mutation(({ ctx, input }) =>
    execute(() => taskService.setPrefix(ctx.user.id, input))),
  prefix: limited("task.prefix", RATES.taskRead).input(taskPrefixInputSchema).query(({ ctx, input }) =>
    execute(() => taskService.prefix(ctx.user.id, input))),
  // The decision picker (FR-17).
  decisionOptions: limited("task.decisionOptions", RATES.taskRead).input(taskDecisionOptionsInputSchema).query(({ ctx, input }) =>
    execute(() => taskService.decisionOptions(ctx.user.id, input))),
});
