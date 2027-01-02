import {
  dataControlsInputSchema,
  downloadExportInputSchema,
  listExportsInputSchema,
  setAuditRetentionInputSchema,
  setMessageRetentionInputSchema,
  startExportInputSchema,
  type DataControlsView,
  type ExportView,
} from "@repo/validators/enterprise";

import { RATES } from "../../../lib/enterprise/limits";
import { retentionService } from "../../data/retention.service";
import { workspaceExportService } from "../../data/workspace-export";
import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { clientOf } from "../../services/session.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

const requestOf = (ctx: { headers: Headers; ip: string | null; requestId: string }) => ({ requestId: ctx.requestId, client: { device: clientOf(ctx.headers).device, ip: ctx.ip } });

// Data retention and export (H7 TDD, APIs; FRD FR-70 to FR-75). Only the
// owner changes a period; exporting takes EXPORT_WORKSPACE.
export const dataControlsRouter = createTRPCRouter({
  get: limited("dataControls.get", RATES.read).input(dataControlsInputSchema).query(({ ctx, input }) =>
    execute<DataControlsView>(() => workspaceExportService.get(ctx.user.id, input)),
  ),
  setMessageRetention: limited("dataControls.change", RATES.data).input(setMessageRetentionInputSchema).mutation(({ ctx, input }) =>
    execute<DataControlsView>(async () => {
      await retentionService.setMessageRetention(ctx.user.id, input, requestOf(ctx));
      return workspaceExportService.get(ctx.user.id, input);
    }),
  ),
  setAuditRetention: limited("dataControls.change", RATES.data).input(setAuditRetentionInputSchema).mutation(({ ctx, input }) =>
    execute<DataControlsView>(async () => {
      await retentionService.setAuditRetention(ctx.user.id, input, requestOf(ctx));
      return workspaceExportService.get(ctx.user.id, input);
    }),
  ),
  startExport: limited("dataControls.export", RATES.data).input(startExportInputSchema).mutation(({ ctx, input }) =>
    execute<ExportView>(() => workspaceExportService.start(ctx.user.id, input, { requestId: ctx.requestId })),
  ),
  exports: limited("dataControls.exports", RATES.read).input(listExportsInputSchema).query(({ ctx, input }) =>
    execute<ExportView[]>(() => workspaceExportService.list(ctx.user.id, input, { requestId: ctx.requestId })),
  ),
  download: limited("dataControls.download", RATES.read).input(downloadExportInputSchema).mutation(({ ctx, input }) =>
    execute<{ url: string }>(async () => ({ url: await workspaceExportService.downloadUrl(ctx.user.id, input.exportId) })),
  ),
});
