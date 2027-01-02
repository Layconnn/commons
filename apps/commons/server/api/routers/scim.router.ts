import {
  createScimTokenInputSchema,
  revokeScimTokenInputSchema,
  scimGetInputSchema,
} from "@repo/validators/enterprise";

import { RATES } from "../../../lib/enterprise/limits";
import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { scimTokenService, type ScimTokenContext } from "../../scim/scim-token.service";
import { clientOf } from "../../services/session.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

const contextOf = (ctx: { requestId: string; headers: Headers; ip: string | null }): ScimTokenContext =>
  ({ requestId: ctx.requestId, client: { device: clientOf(ctx.headers).device, ip: ctx.ip } });

// SCIM settings (H7 TDD, APIs; FRD FR-64). Owner only (MANAGE_SECURITY). The
// endpoint itself is app/api/scim/v2, through server/scim/router.ts.
export const scimRouter = createTRPCRouter({
  get: limited("scim.get", RATES.read).input(scimGetInputSchema)
    .query(({ ctx, input }) => execute(() => scimTokenService.get(ctx.user.id, input.workspaceId, ctx.requestId))),
  createToken: limited("scim.change", RATES.tokenCreate).input(createScimTokenInputSchema)
    .mutation(({ ctx, input }) => execute(() => scimTokenService.create(ctx.user.id, input, contextOf(ctx)))),
  revokeToken: limited("scim.change", RATES.tokenCreate).input(revokeScimTokenInputSchema)
    .mutation(({ ctx, input }) => execute(() => scimTokenService.revoke(ctx.user.id, input, contextOf(ctx)))),
});
