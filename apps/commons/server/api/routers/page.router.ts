import {
  type PageListResult,
  type PageMeta,
  type PageTree,
  type PageTreeNode,
  createPageInputSchema,
  movePageInputSchema,
  pageChildrenInputSchema,
  pageListInputSchema,
  pageRefInputSchema,
  pageTreeInputSchema,
  setPageAccessInputSchema,
  setPageEditorsInputSchema,
  setPageOwnerInputSchema,
  updatePageInputSchema,
} from "@repo/validators/page";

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

// Pages (knowledge TDD, APIs; FRD FR-1 to FR-12). Budgets from NFR-9: page
// create 30, page update (title, icon, move, access) 120 per member per minute.
// Registered by row 1 with final inputs, budgets and output types; row 2
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

type Ok = { ok: true };

export const pageRouter = createTRPCRouter({
  tree: limited("page.tree", 240).input(pageTreeInputSchema).query(() => execute<PageTree>(notBuiltYet)),
  children: limited("page.children", 240).input(pageChildrenInputSchema).query(() => execute<PageTreeNode[]>(notBuiltYet)),
  list: limited("page.list", 120).input(pageListInputSchema).query(() => execute<PageListResult>(notBuiltYet)),
  get: limited("page.get", 240).input(pageRefInputSchema).query(() => execute<PageMeta>(notBuiltYet)),
  create: limited("page.create", 30).input(createPageInputSchema).mutation(() => execute<{ id: string }>(notBuiltYet)),
  update: limited("page.update", 120).input(updatePageInputSchema).mutation(() => execute<Ok>(notBuiltYet)),
  move: limited("page.update", 120).input(movePageInputSchema).mutation(() => execute<Ok>(notBuiltYet)),
  setAccess: limited("page.update", 120).input(setPageAccessInputSchema).mutation(() => execute<Ok>(notBuiltYet)),
  setEditors: limited("page.update", 120).input(setPageEditorsInputSchema).mutation(() => execute<Ok>(notBuiltYet)),
  setOwner: limited("page.update", 120).input(setPageOwnerInputSchema).mutation(() => execute<Ok>(notBuiltYet)),
  trash: limited("page.update", 120).input(pageRefInputSchema).mutation(() => execute<Ok>(notBuiltYet)),
  restore: limited("page.update", 120).input(pageRefInputSchema).mutation(() => execute<Ok>(notBuiltYet)),
  purge: limited("page.purge", 30).input(pageRefInputSchema).mutation(() => execute<Ok>(notBuiltYet)),
  markSeen: limited("page.markSeen", 120).input(pageRefInputSchema).mutation(() => execute<Ok>(notBuiltYet)),
});
