import {
  type TemplateItem,
  type TemplatePreview,
  createPageFromTemplateInputSchema,
  listTemplatesInputSchema,
  previewTemplateInputSchema,
  saveTemplateInputSchema,
  templateRefInputSchema,
  updateTemplateInputSchema,
} from "@repo/validators/page-template";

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

// Templates (knowledge TDD, APIs; FRD FR-23 to FR-26). Budgets from NFR-9:
// template changes 20, page create 30 per member per minute.
// Registered by row 1 with final inputs, budgets and output types; row 4
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const pageTemplateRouter = createTRPCRouter({
  list: limited("pageTemplate.list", 120).input(listTemplatesInputSchema).query(() => execute<TemplateItem[]>(notBuiltYet)),
  preview: limited("pageTemplate.preview", 120).input(previewTemplateInputSchema).query(() => execute<TemplatePreview>(notBuiltYet)),
  saveFromPage: limited("pageTemplate.change", 20).input(saveTemplateInputSchema).mutation(() => execute<{ id: string }>(notBuiltYet)),
  update: limited("pageTemplate.change", 20).input(updateTemplateInputSchema).mutation(() => execute<{ ok: true }>(notBuiltYet)),
  delete: limited("pageTemplate.change", 20).input(templateRefInputSchema).mutation(() => execute<{ ok: true }>(notBuiltYet)),
  createPage: limited("page.create", 30).input(createPageFromTemplateInputSchema).mutation(() => execute<{ id: string }>(notBuiltYet)),
});
