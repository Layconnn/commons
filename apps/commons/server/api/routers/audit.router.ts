import {
  auditExportsInputSchema,
  auditFilterOptionsInputSchema,
  auditNewCountInputSchema,
  exportAuditInputSchema,
  listAuditInputSchema,
} from "@repo/validators/enterprise";

import { RATES } from "../../../lib/enterprise/limits";
import { auditService } from "../../audit/audit.service";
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

// The audit log (H7 TDD, APIs; FRD FR-27 to FR-31). Every procedure takes
// VIEW_AUDIT_LOG, and none edits or deletes an entry (FR-30). newCount has
// its own budget: a busy workspace asks it again on every change.
export const auditRouter = createTRPCRouter({
  list: limited("audit.list", RATES.auditList).input(listAuditInputSchema).query(({ ctx, input }) =>
    execute(() => auditService.list(ctx.user.id, input, { requestId: ctx.requestId })),
  ),
  newCount: limited("audit.newCount", RATES.read).input(auditNewCountInputSchema).query(({ ctx, input }) =>
    execute(() => auditService.newCount(ctx.user.id, input, { requestId: ctx.requestId })),
  ),
  filterOptions: limited("audit.filterOptions", RATES.auditList).input(auditFilterOptionsInputSchema).query(({ ctx, input }) =>
    execute(() => auditService.filterOptions(ctx.user.id, input, { requestId: ctx.requestId })),
  ),
  exports: limited("audit.exports", RATES.auditList).input(auditExportsInputSchema).query(({ ctx, input }) =>
    execute(() => auditService.exports(ctx.user.id, input, { requestId: ctx.requestId })),
  ),
  export: limited("audit.export", RATES.auditExport).input(exportAuditInputSchema).mutation(({ ctx, input }) =>
    execute(() => auditService.export(ctx.user.id, input, { requestId: ctx.requestId, client: { device: clientOf(ctx.headers).device, ip: ctx.ip } })),
  ),
});
