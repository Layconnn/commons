import {
  type CommentThreadView,
  type PageCommentCounts,
  createPageCommentInputSchema,
  editPageCommentInputSchema,
  listPageCommentsInputSchema,
  pageCommentCountsInputSchema,
  pageCommentRefInputSchema,
  pageThreadRefInputSchema,
  replyPageCommentInputSchema,
} from "@repo/validators/page-comment";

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

// Block comments (knowledge TDD, APIs; FRD FR-34 to FR-38). Budget from
// NFR-9: comment 60 per member per minute.
// Registered by row 1 with final inputs, budgets and output types; row 6
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const pageCommentRouter = createTRPCRouter({
  list: limited("pageComment.list", 240).input(listPageCommentsInputSchema).query(() => execute<CommentThreadView[]>(notBuiltYet)),
  counts: limited("pageComment.counts", 240).input(pageCommentCountsInputSchema).query(() => execute<PageCommentCounts>(notBuiltYet)),
  create: limited("pageComment.write", 60).input(createPageCommentInputSchema).mutation(() => execute<CommentThreadView>(notBuiltYet)),
  reply: limited("pageComment.write", 60).input(replyPageCommentInputSchema).mutation(() => execute<CommentThreadView>(notBuiltYet)),
  edit: limited("pageComment.write", 60).input(editPageCommentInputSchema).mutation(() => execute<CommentThreadView>(notBuiltYet)),
  delete: limited("pageComment.write", 60).input(pageCommentRefInputSchema).mutation(() => execute<{ ok: true }>(notBuiltYet)),
  resolve: limited("pageComment.write", 60).input(pageThreadRefInputSchema).mutation(() => execute<CommentThreadView>(notBuiltYet)),
  reopen: limited("pageComment.write", 60).input(pageThreadRefInputSchema).mutation(() => execute<CommentThreadView>(notBuiltYet)),
});
