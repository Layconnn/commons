import {
  createPageFromTemplateInputSchema,
  listTemplatesInputSchema,
  previewTemplateInputSchema,
  saveTemplateInputSchema,
  templateRefInputSchema,
  updateTemplateInputSchema,
} from "@repo/validators/page-template";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { pageTemplateService } from "../../services/page-template.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Templates (knowledge TDD, APIs; FRD FR-23 to FR-26). Budgets from NFR-9:
// template changes 20, page create 30 per member per minute.
export const pageTemplateRouter = createTRPCRouter({
  list: limited("pageTemplate.list", 120).input(listTemplatesInputSchema).query(({ ctx, input }) => execute(() => pageTemplateService.list(ctx.user.id, input))),
  preview: limited("pageTemplate.preview", 120).input(previewTemplateInputSchema).query(({ ctx, input }) => execute(() => pageTemplateService.preview(ctx.user.id, input))),
  saveFromPage: limited("pageTemplate.change", 20).input(saveTemplateInputSchema).mutation(({ ctx, input }) => execute(() => pageTemplateService.saveFromPage(ctx.user.id, input))),
  update: limited("pageTemplate.change", 20).input(updateTemplateInputSchema).mutation(({ ctx, input }) => execute(() => pageTemplateService.update(ctx.user.id, input))),
  delete: limited("pageTemplate.change", 20).input(templateRefInputSchema).mutation(({ ctx, input }) => execute(() => pageTemplateService.delete(ctx.user.id, input))),
  createPage: limited("page.create", 30).input(createPageFromTemplateInputSchema).mutation(({ ctx, input }) => execute(() => pageTemplateService.createPage(ctx.user.id, input))),
});
