import {
  dissentHistoryInputSchema,
  editDissentInputSchema,
  listDissentInputSchema,
  recordDissentInputSchema,
  withdrawDissentInputSchema,
} from "@repo/validators/dissent";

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

// Dissent notes (signature depth TDD, APIs; FRD FR-11, FR-12).
// Registered by row 1 with final inputs and budgets; row 4 replaces each
// notBuiltYet() with its service call and removes the helper.
function notBuiltYet(): never {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const dissentRouter = createTRPCRouter({
  list: limited("dissent.list", 120).input(listDissentInputSchema).query(() => execute(async () => notBuiltYet())),
  record: limited("dissent.record", 30).input(recordDissentInputSchema).mutation(() => execute(async () => notBuiltYet())),
  edit: limited("dissent.edit", 60).input(editDissentInputSchema).mutation(() => execute(async () => notBuiltYet())),
  withdraw: limited("dissent.withdraw", 60).input(withdrawDissentInputSchema).mutation(() => execute(async () => notBuiltYet())),
  history: limited("dissent.history", 80).input(dissentHistoryInputSchema).query(() => execute(async () => notBuiltYet())),
});
