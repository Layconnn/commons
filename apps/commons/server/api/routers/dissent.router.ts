import {
  dissentHistoryInputSchema,
  editDissentInputSchema,
  listDissentInputSchema,
  recordDissentInputSchema,
  withdrawDissentInputSchema,
} from "@repo/validators/dissent";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { dissentService } from "../../services/dissent.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Dissent notes (signature depth TDD, APIs; FRD FR-11, FR-12). Who may
// record, edit or withdraw is checked in the service. Creates share the 30 a
// minute budget and edits 60 (NFR-9).
export const dissentRouter = createTRPCRouter({
  list: limited("dissent.list", 120).input(listDissentInputSchema).query(({ ctx, input }) =>
    execute(() => dissentService.list(ctx.user.id, input)),
  ),
  record: limited("dissent.record", 30).input(recordDissentInputSchema).mutation(({ ctx, input }) =>
    execute(() => dissentService.record(ctx.user.id, input)),
  ),
  edit: limited("dissent.edit", 60).input(editDissentInputSchema).mutation(({ ctx, input }) =>
    execute(() => dissentService.edit(ctx.user.id, input)),
  ),
  withdraw: limited("dissent.withdraw", 60).input(withdrawDissentInputSchema).mutation(({ ctx, input }) =>
    execute(() => dissentService.withdraw(ctx.user.id, input)),
  ),
  history: limited("dissent.history", 80).input(dissentHistoryInputSchema).query(({ ctx, input }) =>
    execute(() => dissentService.history(ctx.user.id, input)),
  ),
});
