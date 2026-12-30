import {
  answerQuestionInputSchema,
  listQuestionsByDiscussionInputSchema,
  markQuestionInputSchema,
  openQuestionCountInputSchema,
  reopenQuestionInputSchema,
} from "@repo/validators/question";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { questionService } from "../../services/question.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Open questions (signature depth TDD, APIs; FRD FR-4 to FR-8). Who may mark,
// answer and reopen is checked in the service. Marks share the 30 a minute
// budget for creates, answers and reopens the 60 for edits (NFR-9).
export const questionRouter = createTRPCRouter({
  mark: limited("question.mark", 30).input(markQuestionInputSchema).mutation(({ ctx, input }) =>
    execute(() => questionService.mark(ctx.user.id, input)),
  ),
  answer: limited("question.answer", 60).input(answerQuestionInputSchema).mutation(({ ctx, input }) =>
    execute(() => questionService.answer(ctx.user.id, input)),
  ),
  reopen: limited("question.reopen", 60).input(reopenQuestionInputSchema).mutation(({ ctx, input }) =>
    execute(() => questionService.reopen(ctx.user.id, input)),
  ),
  listByDiscussion: limited("question.listByDiscussion", 120).input(listQuestionsByDiscussionInputSchema).query(({ ctx, input }) =>
    execute(() => questionService.listByDiscussion(ctx.user.id, input)),
  ),
  openCount: limited("question.openCount", 120).input(openQuestionCountInputSchema).query(({ ctx, input }) =>
    execute(() => questionService.openCount(ctx.user.id, input)),
  ),
});
