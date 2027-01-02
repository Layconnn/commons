import {
  addGrantInputSchema,
  explainPermissionsInputSchema,
  permissionsMatrixInputSchema,
  permissionsMineInputSchema,
  removeGrantInputSchema,
  setLowestRoleInputSchema,
  type CapabilityExplain,
  type CapabilityGrantView,
  type PermissionsMatrix,
} from "@repo/validators/enterprise";

import { RATES } from "../../../lib/enterprise/limits";
import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { capabilitySet } from "../../permissions/capability-set";
import { permissionsService, type PermissionsContext } from "../../permissions/permissions.service";
import { clientOf } from "../../services/session.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Roles and permissions (H7 TDD, APIs; FRD FR-14 to FR-19). mine is the
// viewer's own capability set, for showing and hiding controls
// (hooks/useCapabilities.ts). A guest's answer is NOT_FOUND.
const contextOf = (ctx: { requestId: string; headers: Headers; ip: string | null }): PermissionsContext => ({
  requestId: ctx.requestId,
  client: { device: clientOf(ctx.headers).device, ip: ctx.ip },
});

export const permissionsRouter = createTRPCRouter({
  mine: limited("permissions.mine", RATES.read).input(permissionsMineInputSchema).query(({ ctx, input }) => execute<CapabilityExplain>(() => capabilitySet(input.workspaceId, ctx.user.id))),
  matrix: limited("permissions.matrix", RATES.read).input(permissionsMatrixInputSchema).query(({ ctx, input }) => execute<PermissionsMatrix>(() => permissionsService.matrix(ctx.user.id, input))),
  setLowestRole: limited("permissions.change", RATES.policy).input(setLowestRoleInputSchema).mutation(({ ctx, input }) => execute<{ success: true }>(() => permissionsService.setLowestRole(ctx.user.id, input, contextOf(ctx)))),
  addGrant: limited("permissions.change", RATES.policy).input(addGrantInputSchema).mutation(({ ctx, input }) => execute<CapabilityGrantView>(() => permissionsService.addGrant(ctx.user.id, input, contextOf(ctx)))),
  removeGrant: limited("permissions.change", RATES.policy).input(removeGrantInputSchema).mutation(({ ctx, input }) => execute<{ success: true }>(() => permissionsService.removeGrant(ctx.user.id, input, contextOf(ctx)))),
  explain: limited("permissions.explain", RATES.read).input(explainPermissionsInputSchema).query(({ ctx, input }) => execute<CapabilityExplain>(() => permissionsService.explain(ctx.user.id, input))),
});
