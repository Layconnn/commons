import {
  answerQuestionInputSchema,
  listQuestionsByDiscussionInputSchema,
  markQuestionInputSchema,
  openQuestionCountInputSchema,
  reopenQuestionInputSchema,
} from "@repo/validators/question";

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

// Open questions (signature depth TDD, APIs; FRD FR-4 to FR-8).
// Registered by row 1 with final inputs and budgets; row 3 replaces each
// notBuiltYet() with its service call and removes the helper.
function notBuiltYet(): never {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const questionRouter = createTRPCRouter({
  mark: limited("question.mark", 30).input(markQuestionInputSchema).mutation(() => execute(async () => notBuiltYet())),
  answer: limited("question.answer", 60).input(answerQuestionInputSchema).mutation(() => execute(async () => notBuiltYet())),
  reopen: limited("question.reopen", 60).input(reopenQuestionInputSchema).mutation(() => execute(async () => notBuiltYet())),
  listByDiscussion: limited("question.listByDiscussion", 120).input(listQuestionsByDiscussionInputSchema).query(() => execute(async () => notBuiltYet())),
  openCount: limited("question.openCount", 120).input(openQuestionCountInputSchema).query(() => execute(async () => notBuiltYet())),
});
