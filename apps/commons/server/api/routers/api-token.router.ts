import {
  createPersonalTokenInputSchema,
  createWorkspaceTokenInputSchema,
  listMyTokensInputSchema,
  listWorkspaceTokensInputSchema,
  revokeMyTokenInputSchema,
  revokeWorkspaceTokenInputSchema,
} from "@repo/validators/enterprise";

import { RATES } from "../../../lib/enterprise/limits";
import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { clientOf } from "../../services/session.service";
import { apiTokenService, type TokenContext } from "../../tokens/api-token.service";
import { createTRPCRouter, protectedProcedure, type TRPCContext } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// The admin event's device and address.
const contextOf = (ctx: TRPCContext): TokenContext => ({ requestId: ctx.requestId, client: { device: clientOf(ctx.headers).device, ip: ctx.ip } });

// API tokens (H7 TDD, APIs; FRD FR-32 to FR-34). Mutations refresh the
// owner's other tabs (server/live/personal.ts); the service refreshes the
// workspace's API page.
export const apiTokenRouter = createTRPCRouter({
  listMine: limited("apiToken.list", RATES.read).input(listMyTokensInputSchema).query(({ ctx }) => execute(() => apiTokenService.listMine(ctx.user.id))),
  createPersonal: limited("apiToken.create", RATES.tokenCreate).input(createPersonalTokenInputSchema).mutation(({ ctx, input }) => execute(() => apiTokenService.createPersonal(ctx.user.id, input, contextOf(ctx)))),
  revokeMine: limited("apiToken.change", RATES.tokenChange).input(revokeMyTokenInputSchema).mutation(({ ctx, input }) => execute(() => apiTokenService.revokeMine(ctx.user.id, input, contextOf(ctx)))),
  listWorkspace: limited("apiToken.list", RATES.read).input(listWorkspaceTokensInputSchema).query(({ ctx, input }) => execute(() => apiTokenService.listWorkspace(ctx.user.id, input, ctx))),
  createWorkspace: limited("apiToken.create", RATES.tokenCreate).input(createWorkspaceTokenInputSchema).mutation(({ ctx, input }) => execute(() => apiTokenService.createWorkspace(ctx.user.id, input, contextOf(ctx)))),
  revokeWorkspace: limited("apiToken.change", RATES.tokenChange).input(revokeWorkspaceTokenInputSchema).mutation(({ ctx, input }) => execute(() => apiTokenService.revokeWorkspace(ctx.user.id, input, contextOf(ctx)))),
});
