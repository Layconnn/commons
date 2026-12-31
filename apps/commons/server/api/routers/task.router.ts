import {
  type CreateTaskResult,
  type MyTasksResult,
  type TaskDetail,
  type TaskHistoryItem,
  type TaskListResult,
  type TaskPrefixInfo,
  bulkUpdateTasksInputSchema,
  createTaskInputSchema,
  deleteTaskInputSchema,
  listTasksInputSchema,
  moveTaskInputSchema,
  myTasksInputSchema,
  setTaskPrefixInputSchema,
  taskBoardInputSchema,
  taskHistoryInputSchema,
  taskPrefixInputSchema,
  taskRefInputSchema,
  updateTaskInputSchema,
} from "@repo/validators/task";

import { RATES } from "../../../lib/work/limits";
import { AppError, execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { taskBoardService } from "../../services/task-board.service";
import { taskHistoryService } from "../../services/task-history.service";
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
// delete 30 per member per minute. Row 2 fills every procedure but move and
// board, which row 5 fills.
// Registered by row 1 with final inputs, budgets and output types; row 2
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

type Ok = { ok: true };

export const taskRouter = createTRPCRouter({
  create: limited("task.create", RATES.taskCreate).input(createTaskInputSchema).mutation(() => execute<CreateTaskResult>(notBuiltYet)),
  update: limited("task.update", RATES.taskUpdate).input(updateTaskInputSchema).mutation(() => execute<TaskDetail>(notBuiltYet)),
  move: limited("task.move", RATES.taskMove).input(moveTaskInputSchema).mutation(({ ctx, input }) => execute(() => taskBoardService.move(ctx.user.id, input))),
  bulkUpdate: limited("task.bulkUpdate", RATES.taskBulk).input(bulkUpdateTasksInputSchema).mutation(() => execute<{ updated: number }>(notBuiltYet)),
  delete: limited("task.delete", RATES.taskDelete).input(deleteTaskInputSchema).mutation(() => execute<Ok>(notBuiltYet)),
  get: limited("task.get", RATES.taskRead).input(taskRefInputSchema).query(() => execute<TaskDetail>(notBuiltYet)),
  list: limited("task.list", RATES.taskRead).input(listTasksInputSchema).query(() => execute<TaskListResult>(notBuiltYet)),
  board: limited("task.board", RATES.taskRead).input(taskBoardInputSchema).query(({ ctx, input }) => execute(() => taskBoardService.board(ctx.user.id, input))),
  mine: limited("task.mine", RATES.taskRead).input(myTasksInputSchema).query(() => execute<MyTasksResult>(notBuiltYet)),
  history: limited("task.history", RATES.taskRead).input(taskHistoryInputSchema).query(({ ctx, input }) => execute<{ items: TaskHistoryItem[]; nextCursor: string | null }>(() => taskHistoryService.history(ctx.user.id, input))),
  setPrefix: limited("task.setPrefix", RATES.taskUpdate).input(setTaskPrefixInputSchema).mutation(() => execute<TaskPrefixInfo>(notBuiltYet)),
  prefix: limited("task.prefix", RATES.taskRead).input(taskPrefixInputSchema).query(() => execute<TaskPrefixInfo>(notBuiltYet)),
});
