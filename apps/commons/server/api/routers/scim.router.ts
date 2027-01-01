import {
  createScimTokenInputSchema,
  revokeScimTokenInputSchema,
  scimGetInputSchema,
  type CreatedToken,
  type ScimView,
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

// SCIM settings (H7 TDD, APIs; FRD FR-64). Owner only (MANAGE_SECURITY).
// Registered by row 1 with final inputs, budgets and output types; row 10
// replaces each notBuiltYet with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const scimRouter = createTRPCRouter({
  get: limited("scim.get", RATES.read).input(scimGetInputSchema).query(() => execute<ScimView>(notBuiltYet)),
  createToken: limited("scim.change", RATES.tokenCreate).input(createScimTokenInputSchema).mutation(() => execute<CreatedToken>(notBuiltYet)),
  revokeToken: limited("scim.change", RATES.tokenCreate).input(revokeScimTokenInputSchema).mutation(() => execute<{ success: true }>(notBuiltYet)),
});
