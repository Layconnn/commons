import {
  type ProjectDetail,
  type ProjectListItem,
  completeProjectInputSchema,
  createProjectInputSchema,
  deleteProjectInputSchema,
  listProjectsInputSchema,
  projectRefInputSchema,
  setProjectDecisionsInputSchema,
  updateProjectInputSchema,
} from "@repo/validators/project";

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

// Projects (work TDD, APIs; FRD FR-29 to FR-34). Budgets from NFR-9: project
// create 20, project update 60 per member per minute.
// Registered by row 1 with final inputs, budgets and output types; row 5
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

type Ok = { ok: true };

export const projectRouter = createTRPCRouter({
  list: limited("project.list", RATES.taskRead).input(listProjectsInputSchema).query(() => execute<ProjectListItem[]>(notBuiltYet)),
  get: limited("project.get", RATES.taskRead).input(projectRefInputSchema).query(() => execute<ProjectDetail>(notBuiltYet)),
  create: limited("project.create", RATES.projectCreate).input(createProjectInputSchema).mutation(() => execute<{ id: string }>(notBuiltYet)),
  update: limited("project.update", RATES.projectUpdate).input(updateProjectInputSchema).mutation(() => execute<ProjectDetail>(notBuiltYet)),
  setDecisions: limited("project.update", RATES.projectUpdate).input(setProjectDecisionsInputSchema).mutation(() => execute<Ok>(notBuiltYet)),
  complete: limited("project.update", RATES.projectUpdate).input(completeProjectInputSchema).mutation(() => execute<ProjectDetail>(notBuiltYet)),
  delete: limited("project.delete", RATES.projectUpdate).input(deleteProjectInputSchema).mutation(() => execute<Ok>(notBuiltYet)),
});
