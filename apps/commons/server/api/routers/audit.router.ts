import {
  auditFilterOptionsInputSchema,
  exportAuditInputSchema,
  listAuditInputSchema,
  type AuditExportResult,
  type AuditFilterOptions,
  type AuditPage,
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

// The audit log (H7 TDD, APIs; FRD FR-27 to FR-31). Every procedure takes
// VIEW_AUDIT_LOG.
// Registered by row 1 with final inputs, budgets and output types; row 5
// replaces each notBuiltYet with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const auditRouter = createTRPCRouter({
  list: limited("audit.list", RATES.auditList).input(listAuditInputSchema).query(() => execute<AuditPage>(notBuiltYet)),
  filterOptions: limited("audit.list", RATES.auditList).input(auditFilterOptionsInputSchema).query(() => execute<AuditFilterOptions>(notBuiltYet)),
  export: limited("audit.export", RATES.auditExport).input(exportAuditInputSchema).mutation(() => execute<AuditExportResult>(notBuiltYet)),
});
