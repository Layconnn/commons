import {
  createSavedViewInputSchema,
  deleteSavedViewInputSchema,
  listSavedViewsInputSchema,
  moveSavedViewInputSchema,
  renameSavedViewInputSchema,
} from "@repo/validators/saved-view";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { savedViewService } from "../../services/saved-view.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Saved views (signature depth TDD, APIs; FRD FR-37, FR-38). Personal: the
// service shows and changes only the caller's own views, and the views.changed
// notice comes from server/live/personal.ts for savedView.* mutations. Every
// mutation returns the member's fresh list for that workspace.
export const savedViewRouter = createTRPCRouter({
  list: limited("savedView.list", 120).input(listSavedViewsInputSchema).query(({ ctx, input }) =>
    execute(() => savedViewService.list(ctx.user.id, input, ctx.requestId)),
  ),
  create: limited("savedView.create", 30).input(createSavedViewInputSchema).mutation(({ ctx, input }) =>
    execute(() => savedViewService.create(ctx.user.id, input)),
  ),
  rename: limited("savedView.rename", 60).input(renameSavedViewInputSchema).mutation(({ ctx, input }) =>
    execute(() => savedViewService.rename(ctx.user.id, input)),
  ),
  move: limited("savedView.move", 60).input(moveSavedViewInputSchema).mutation(({ ctx, input }) =>
    execute(() => savedViewService.move(ctx.user.id, input)),
  ),
  delete: limited("savedView.delete", 60).input(deleteSavedViewInputSchema).mutation(({ ctx, input }) =>
    execute(() => savedViewService.delete(ctx.user.id, input)),
  ),
});
