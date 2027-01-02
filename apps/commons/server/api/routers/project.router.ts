import {
  completeProjectInputSchema,
  createProjectInputSchema,
  deleteProjectInputSchema,
  listProjectsInputSchema,
  projectRefInputSchema,
  setProjectDecisionsInputSchema,
  updateProjectInputSchema,
} from "@repo/validators/project";

import { RATES } from "../../../lib/work/limits";
import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { projectService } from "../../services/project.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Projects (work TDD, APIs; FRD FR-29 to FR-34). Budgets from NFR-9: project
// create 20, project update 60 per member per minute. Every member reads,
// creates and edits; the creator or a manager deletes (project.service.ts).
export const projectRouter = createTRPCRouter({
  list: limited("project.list", RATES.taskRead).input(listProjectsInputSchema).query(({ ctx, input }) => execute(() => projectService.list(ctx.user.id, input))),
  get: limited("project.get", RATES.taskRead).input(projectRefInputSchema).query(({ ctx, input }) => execute(() => projectService.get(ctx.user.id, input))),
  create: limited("project.create", RATES.projectCreate).input(createProjectInputSchema).mutation(({ ctx, input }) => execute(() => projectService.create(ctx.user.id, input))),
  update: limited("project.update", RATES.projectUpdate).input(updateProjectInputSchema).mutation(({ ctx, input }) => execute(() => projectService.update(ctx.user.id, input))),
  setDecisions: limited("project.update", RATES.projectUpdate).input(setProjectDecisionsInputSchema).mutation(({ ctx, input }) => execute(() => projectService.setDecisions(ctx.user.id, input))),
  complete: limited("project.update", RATES.projectUpdate).input(completeProjectInputSchema).mutation(({ ctx, input }) => execute(() => projectService.complete(ctx.user.id, input))),
  delete: limited("project.delete", RATES.projectUpdate).input(deleteProjectInputSchema).mutation(({ ctx, input }) => execute(() => projectService.delete(ctx.user.id, input))),
});
