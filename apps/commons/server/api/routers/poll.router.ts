import {
  createPollInputSchema,
  pollRefInputSchema,
  votePollInputSchema,
} from "@repo/validators/poll";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { pollService } from "../../services/poll.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Polls (real time TDD, APIs; FRD FR-35 to FR-40). Budgets from NFR-9: poll
// create 20, vote 120 per member per minute.
export const pollRouter = createTRPCRouter({
  create: limited("poll.create", 20).input(createPollInputSchema).mutation(({ ctx, input }) =>
    execute(() => pollService.create(ctx.user.id, input, { requestId: ctx.requestId })),
  ),
  get: limited("poll.get", 240).input(pollRefInputSchema).query(({ ctx, input }) =>
    execute(() => pollService.get(ctx.user.id, input)),
  ),
  vote: limited("poll.vote", 120).input(votePollInputSchema).mutation(({ ctx, input }) =>
    execute(() => pollService.vote(ctx.user.id, input)),
  ),
  close: limited("poll.close", 30).input(pollRefInputSchema).mutation(({ ctx, input }) =>
    execute(() => pollService.close(ctx.user.id, input)),
  ),
  convertDraft: limited("poll.convertDraft", 60).input(pollRefInputSchema).query(({ ctx, input }) =>
    execute(() => pollService.convertDraft(ctx.user.id, input)),
  ),
});
