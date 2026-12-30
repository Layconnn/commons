import {
  createSavedViewInputSchema,
  deleteSavedViewInputSchema,
  listSavedViewsInputSchema,
  moveSavedViewInputSchema,
  renameSavedViewInputSchema,
} from "@repo/validators/saved-view";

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

// Saved views (signature depth TDD, APIs; FRD FR-37, FR-38). Personal: the
// views.changed notice comes from server/live/personal.ts for savedView.* mutations.
// Registered by row 1 with final inputs and budgets; row 8 replaces each
// notBuiltYet() with its service call and removes the helper.
function notBuiltYet(): never {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const savedViewRouter = createTRPCRouter({
  list: limited("savedView.list", 120).input(listSavedViewsInputSchema).query(() => execute(async () => notBuiltYet())),
  create: limited("savedView.create", 30).input(createSavedViewInputSchema).mutation(() => execute(async () => notBuiltYet())),
  rename: limited("savedView.rename", 60).input(renameSavedViewInputSchema).mutation(() => execute(async () => notBuiltYet())),
  move: limited("savedView.move", 60).input(moveSavedViewInputSchema).mutation(() => execute(async () => notBuiltYet())),
  delete: limited("savedView.delete", 60).input(deleteSavedViewInputSchema).mutation(() => execute(async () => notBuiltYet())),
});
