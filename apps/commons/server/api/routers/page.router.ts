import {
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

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { pageService } from "../../services/page.service";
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
export const pageRouter = createTRPCRouter({
  tree: limited("page.tree", 240).input(pageTreeInputSchema).query(({ ctx, input }) => execute(() => pageService.tree(ctx.user.id, input))),
  children: limited("page.children", 240).input(pageChildrenInputSchema).query(({ ctx, input }) => execute(() => pageService.children(ctx.user.id, input))),
  list: limited("page.list", 120).input(pageListInputSchema).query(({ ctx, input }) => execute(() => pageService.list(ctx.user.id, input))),
  get: limited("page.get", 240).input(pageRefInputSchema).query(({ ctx, input }) => execute(() => pageService.get(ctx.user.id, input))),
  create: limited("page.create", 30).input(createPageInputSchema).mutation(({ ctx, input }) => execute(() => pageService.create(ctx.user.id, input))),
  update: limited("page.update", 120).input(updatePageInputSchema).mutation(({ ctx, input }) => execute(() => pageService.update(ctx.user.id, input))),
  move: limited("page.update", 120).input(movePageInputSchema).mutation(({ ctx, input }) => execute(() => pageService.move(ctx.user.id, input))),
  setAccess: limited("page.update", 120).input(setPageAccessInputSchema).mutation(({ ctx, input }) => execute(() => pageService.setAccess(ctx.user.id, input))),
  setEditors: limited("page.update", 120).input(setPageEditorsInputSchema).mutation(({ ctx, input }) => execute(() => pageService.setEditors(ctx.user.id, input))),
  setOwner: limited("page.update", 120).input(setPageOwnerInputSchema).mutation(({ ctx, input }) => execute(() => pageService.setOwner(ctx.user.id, input))),
  trash: limited("page.update", 120).input(pageRefInputSchema).mutation(({ ctx, input }) => execute(() => pageService.trash(ctx.user.id, input))),
  restore: limited("page.update", 120).input(pageRefInputSchema).mutation(({ ctx, input }) => execute(() => pageService.restore(ctx.user.id, input))),
  purge: limited("page.purge", 30).input(pageRefInputSchema).mutation(({ ctx, input }) => execute(() => pageService.purge(ctx.user.id, input))),
  markSeen: limited("page.markSeen", 120).input(pageRefInputSchema).mutation(({ ctx, input }) => execute(() => pageService.markSeen(ctx.user.id, input))),
});
