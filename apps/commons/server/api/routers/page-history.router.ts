import {
  type VersionContent,
  type VersionDiff,
  type VersionItem,
  listPageVersionsInputSchema,
  namePageVersionInputSchema,
  pageVersionRefInputSchema,
} from "@repo/validators/page-history";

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

// History (knowledge TDD, APIs; FRD FR-39 to FR-43). Budgets from NFR-9:
// version name 20, restore 10 per member per minute.
// Registered by row 1 with final inputs, budgets and output types; row 7
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const pageHistoryRouter = createTRPCRouter({
  list: limited("pageHistory.list", 120).input(listPageVersionsInputSchema).query(() => execute<{ items: VersionItem[]; nextCursor: string | null }>(notBuiltYet)),
  get: limited("pageHistory.get", 120).input(pageVersionRefInputSchema).query(() => execute<VersionContent>(notBuiltYet)),
  diff: limited("pageHistory.diff", 120).input(pageVersionRefInputSchema).query(() => execute<VersionDiff>(notBuiltYet)),
  name: limited("pageHistory.name", 20).input(namePageVersionInputSchema).mutation(() => execute<VersionItem>(notBuiltYet)),
  restore: limited("pageHistory.restore", 10).input(pageVersionRefInputSchema).mutation(() => execute<{ seq: number }>(notBuiltYet)),
});
