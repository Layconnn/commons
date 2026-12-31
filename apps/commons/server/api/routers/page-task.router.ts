import {
  decisionFollowUpsInputSchema,
  myActionItemsInputSchema,
  setActionItemDoneInputSchema,
} from "@repo/validators/meeting";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { pageTaskService } from "../../services/page-task.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Action items (knowledge TDD, APIs; FRD FR-67 to FR-69). Budget from NFR-9:
// task done 60 per member per minute.
export const pageTaskRouter = createTRPCRouter({
  mine: limited("pageTask.mine", 240).input(myActionItemsInputSchema).query(({ ctx, input }) =>
    execute(() => pageTaskService.mine(ctx.user.id, input)),
  ),
  setDone: limited("pageTask.setDone", 60).input(setActionItemDoneInputSchema).mutation(({ ctx, input }) =>
    execute(() => pageTaskService.setDone(ctx.user.id, input)),
  ),
  forDecision: limited("pageTask.forDecision", 240).input(decisionFollowUpsInputSchema).query(({ ctx, input }) =>
    execute(() => pageTaskService.forDecision(ctx.user.id, input)),
  ),
});
