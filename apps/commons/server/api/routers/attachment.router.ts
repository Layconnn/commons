import { attachToPageInputSchema, createUploadInputSchema, pageAttachmentsInputSchema, storageUsageInputSchema } from "@repo/validators/files";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { attachmentService } from "../../services/files/attachment.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

export const attachmentRouter = createTRPCRouter({
  // Whether attaching is switched on (NFR-6); the composer hides it otherwise.
  config: protectedProcedure.query(() => attachmentService.config()),
  // Workspace settings PRD, FR-3 and FR-4.
  storageUsage: limited("attachment.storageUsage", 60).input(storageUsageInputSchema).query(({ ctx, input }) =>
    execute(() => attachmentService.storageUsage(ctx.user.id, input.workspaceId)),
  ),
  createUpload: limited("attachment.createUpload", 30).input(createUploadInputSchema).mutation(({ ctx, input }) =>
    execute(() => attachmentService.createUpload(ctx.user.id, input)),
  ),
  // Knowledge (H4 FR-19): an upload claimed by a page, and a page's files.
  attachToPage: limited("attachment.attachToPage", 30).input(attachToPageInputSchema).mutation(({ ctx, input }) =>
    execute(() => attachmentService.attachToPage(ctx.user.id, input)),
  ),
  forPage: limited("attachment.forPage", 240).input(pageAttachmentsInputSchema).query(({ ctx, input }) =>
    execute(() => attachmentService.forPage(ctx.user.id, input)),
  ),
});
