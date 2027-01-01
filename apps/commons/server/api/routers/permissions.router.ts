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
import { AppError, execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { capabilitySet } from "../../permissions/capability-set";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Roles and permissions (H7 TDD, APIs; FRD FR-14 to FR-19). mine is complete:
// the viewer's own capability set, for showing and hiding controls
// (hooks/useCapabilities.ts). A guest's answer is NOT_FOUND.
// Registered by row 1 with final inputs, budgets and output types; row 3
// replaces each notBuiltYet with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const permissionsRouter = createTRPCRouter({
  mine: limited("permissions.mine", RATES.read).input(permissionsMineInputSchema).query(({ ctx, input }) => execute<CapabilityExplain>(() => capabilitySet(input.workspaceId, ctx.user.id))),
  matrix: limited("permissions.matrix", RATES.read).input(permissionsMatrixInputSchema).query(() => execute<PermissionsMatrix>(notBuiltYet)),
  setLowestRole: limited("permissions.change", RATES.policy).input(setLowestRoleInputSchema).mutation(() => execute<{ success: true }>(notBuiltYet)),
  addGrant: limited("permissions.change", RATES.policy).input(addGrantInputSchema).mutation(() => execute<CapabilityGrantView>(notBuiltYet)),
  removeGrant: limited("permissions.change", RATES.policy).input(removeGrantInputSchema).mutation(() => execute<{ success: true }>(notBuiltYet)),
  explain: limited("permissions.explain", RATES.read).input(explainPermissionsInputSchema).query(() => execute<CapabilityExplain>(notBuiltYet)),
});
