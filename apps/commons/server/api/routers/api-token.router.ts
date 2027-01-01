import {
  createPersonalTokenInputSchema,
  createWorkspaceTokenInputSchema,
  listMyTokensInputSchema,
  listWorkspaceTokensInputSchema,
  revokeMyTokenInputSchema,
  revokeWorkspaceTokenInputSchema,
  type ApiTokenView,
  type CreatedToken,
  type WorkspaceTokensView,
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

// API tokens (H7 TDD, APIs; FRD FR-32 to FR-34). Mutations refresh the
// owner's other tabs (server/live/personal.ts).
// Registered by row 1 with final inputs, budgets and output types; row 6
// replaces each notBuiltYet with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const apiTokenRouter = createTRPCRouter({
  listMine: limited("apiToken.list", RATES.read).input(listMyTokensInputSchema).query(() => execute<ApiTokenView[]>(notBuiltYet)),
  createPersonal: limited("apiToken.create", RATES.tokenCreate).input(createPersonalTokenInputSchema).mutation(() => execute<CreatedToken>(notBuiltYet)),
  revokeMine: limited("apiToken.change", RATES.tokenChange).input(revokeMyTokenInputSchema).mutation(() => execute<{ success: true }>(notBuiltYet)),
  listWorkspace: limited("apiToken.list", RATES.read).input(listWorkspaceTokensInputSchema).query(() => execute<WorkspaceTokensView>(notBuiltYet)),
  createWorkspace: limited("apiToken.create", RATES.tokenCreate).input(createWorkspaceTokenInputSchema).mutation(() => execute<CreatedToken>(notBuiltYet)),
  revokeWorkspace: limited("apiToken.change", RATES.tokenChange).input(revokeWorkspaceTokenInputSchema).mutation(() => execute<{ success: true }>(notBuiltYet)),
});
