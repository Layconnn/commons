import {
  listPageVersionsInputSchema,
  namePageVersionInputSchema,
  pageVersionRefInputSchema,
} from "@repo/validators/page-history";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { pageHistoryService } from "../../services/page-history.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// History (knowledge TDD, APIs; FRD FR-39 to FR-43). Budgets from NFR-9:
// version name 20, restore 10 per member per minute.
export const pageHistoryRouter = createTRPCRouter({
  list: limited("pageHistory.list", 120).input(listPageVersionsInputSchema).query(({ ctx, input }) =>
    execute(() => pageHistoryService.list(ctx.user.id, input)),
  ),
  get: limited("pageHistory.get", 120).input(pageVersionRefInputSchema).query(({ ctx, input }) =>
    execute(() => pageHistoryService.get(ctx.user.id, input)),
  ),
  diff: limited("pageHistory.diff", 120).input(pageVersionRefInputSchema).query(({ ctx, input }) =>
    execute(() => pageHistoryService.diff(ctx.user.id, input)),
  ),
  name: limited("pageHistory.name", 20).input(namePageVersionInputSchema).mutation(({ ctx, input }) =>
    execute(() => pageHistoryService.name(ctx.user.id, input)),
  ),
  restore: limited("pageHistory.restore", 10).input(pageVersionRefInputSchema).mutation(({ ctx, input }) =>
    execute(() => pageHistoryService.restore(ctx.user.id, input)),
  ),
});
