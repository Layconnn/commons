import {
  addDecisionLinkInputSchema,
  decisionLinkCandidatesInputSchema,
  listDecisionLinksInputSchema,
  removeDecisionLinkInputSchema,
} from "@repo/validators/decision-link";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { decisionLinkService } from "../../services/decision-link.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Links between decisions (signature depth TDD, APIs; FRD FR-29, FR-30):
// stewards of either decision, checked in the service. Adding shares the 30 a
// minute budget for creates and removing the 60 for edits (NFR-9).
export const decisionLinkRouter = createTRPCRouter({
  list: limited("decisionLink.list", 120).input(listDecisionLinksInputSchema).query(({ ctx, input }) =>
    execute(() => decisionLinkService.list(ctx.user.id, input)),
  ),
  add: limited("decisionLink.add", 30).input(addDecisionLinkInputSchema).mutation(({ ctx, input }) =>
    execute(() => decisionLinkService.add(ctx.user.id, input)),
  ),
  remove: limited("decisionLink.remove", 60).input(removeDecisionLinkInputSchema).mutation(({ ctx, input }) =>
    execute(() => decisionLinkService.remove(ctx.user.id, input)),
  ),
  candidates: limited("decisionLink.candidates", 80).input(decisionLinkCandidatesInputSchema).query(({ ctx, input }) =>
    execute(() => decisionLinkService.candidates(ctx.user.id, input)),
  ),
});
