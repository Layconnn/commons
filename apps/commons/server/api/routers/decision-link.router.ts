import {
  addDecisionLinkInputSchema,
  decisionLinkCandidatesInputSchema,
  listDecisionLinksInputSchema,
  removeDecisionLinkInputSchema,
} from "@repo/validators/decision-link";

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

// Links between decisions (signature depth TDD, APIs; FRD FR-29, FR-30).
// Registered by row 1 with final inputs and budgets; row 6 replaces each
// notBuiltYet() with its service call and removes the helper.
function notBuiltYet(): never {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const decisionLinkRouter = createTRPCRouter({
  list: limited("decisionLink.list", 120).input(listDecisionLinksInputSchema).query(() => execute(async () => notBuiltYet())),
  add: limited("decisionLink.add", 30).input(addDecisionLinkInputSchema).mutation(() => execute(async () => notBuiltYet())),
  remove: limited("decisionLink.remove", 60).input(removeDecisionLinkInputSchema).mutation(() => execute(async () => notBuiltYet())),
  candidates: limited("decisionLink.candidates", 80).input(decisionLinkCandidatesInputSchema).query(() => execute(async () => notBuiltYet())),
});
