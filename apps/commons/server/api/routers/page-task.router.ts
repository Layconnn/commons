import {
  type ActionItem,
  decisionFollowUpsInputSchema,
  myActionItemsInputSchema,
  setActionItemDoneInputSchema,
} from "@repo/validators/meeting";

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

// Action items (knowledge TDD, APIs; FRD FR-67 to FR-69). Budget from NFR-9:
// task done 60 per member per minute.
// Registered by row 1 with final inputs, budgets and output types; row 11
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const pageTaskRouter = createTRPCRouter({
  mine: limited("pageTask.mine", 240).input(myActionItemsInputSchema).query(() => execute<ActionItem[]>(notBuiltYet)),
  setDone: limited("pageTask.setDone", 60).input(setActionItemDoneInputSchema).mutation(() => execute<ActionItem>(notBuiltYet)),
  forDecision: limited("pageTask.forDecision", 240).input(decisionFollowUpsInputSchema).query(() => execute<ActionItem[]>(notBuiltYet)),
});
