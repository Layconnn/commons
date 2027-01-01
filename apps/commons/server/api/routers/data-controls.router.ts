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

// Data retention and export (H7 TDD, APIs; FRD FR-70 to FR-75).
// Registered by row 1 with final inputs, budgets and output types; row 11
// replaces each notBuiltYet with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const dataControlsRouter = createTRPCRouter({
  get: limited("dataControls.get", RATES.read).input(dataControlsInputSchema).query(() => execute<DataControlsView>(notBuiltYet)),
  setMessageRetention: limited("dataControls.change", RATES.data).input(setMessageRetentionInputSchema).mutation(() => execute<DataControlsView>(notBuiltYet)),
  setAuditRetention: limited("dataControls.change", RATES.data).input(setAuditRetentionInputSchema).mutation(() => execute<DataControlsView>(notBuiltYet)),
  startExport: limited("dataControls.export", RATES.data).input(startExportInputSchema).mutation(() => execute<ExportView>(notBuiltYet)),
  exports: limited("dataControls.get", RATES.read).input(listExportsInputSchema).query(() => execute<ExportView[]>(notBuiltYet)),
  download: limited("dataControls.download", RATES.read).input(downloadExportInputSchema).mutation(() => execute<{ url: string }>(notBuiltYet)),
});
