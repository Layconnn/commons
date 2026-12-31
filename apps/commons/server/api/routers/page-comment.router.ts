import {
  createPageCommentInputSchema,
  editPageCommentInputSchema,
  listPageCommentsInputSchema,
  pageCommentCountsInputSchema,
  pageCommentRefInputSchema,
  pageThreadRefInputSchema,
  replyPageCommentInputSchema,
} from "@repo/validators/page-comment";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { pageCommentService } from "../../services/page-comment.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Block comments (knowledge TDD, APIs; FRD FR-34 to FR-38). Budget from
// NFR-9: comment 60 per member per minute.
export const pageCommentRouter = createTRPCRouter({
  list: limited("pageComment.list", 240).input(listPageCommentsInputSchema).query(({ ctx, input }) =>
    execute(() => pageCommentService.list(ctx.user.id, input)),
  ),
  counts: limited("pageComment.counts", 240).input(pageCommentCountsInputSchema).query(({ ctx, input }) =>
    execute(() => pageCommentService.counts(ctx.user.id, input)),
  ),
  create: limited("pageComment.write", 60).input(createPageCommentInputSchema).mutation(({ ctx, input }) =>
    execute(() => pageCommentService.create(ctx.user.id, input, { requestId: ctx.requestId })),
  ),
  reply: limited("pageComment.write", 60).input(replyPageCommentInputSchema).mutation(({ ctx, input }) =>
    execute(() => pageCommentService.reply(ctx.user.id, input, { requestId: ctx.requestId })),
  ),
  edit: limited("pageComment.write", 60).input(editPageCommentInputSchema).mutation(({ ctx, input }) =>
    execute(() => pageCommentService.edit(ctx.user.id, input)),
  ),
  delete: limited("pageComment.write", 60).input(pageCommentRefInputSchema).mutation(({ ctx, input }) =>
    execute(() => pageCommentService.delete(ctx.user.id, input)),
  ),
  resolve: limited("pageComment.write", 60).input(pageThreadRefInputSchema).mutation(({ ctx, input }) =>
    execute(() => pageCommentService.resolve(ctx.user.id, input)),
  ),
  reopen: limited("pageComment.write", 60).input(pageThreadRefInputSchema).mutation(({ ctx, input }) =>
    execute(() => pageCommentService.reopen(ctx.user.id, input)),
  ),
});
