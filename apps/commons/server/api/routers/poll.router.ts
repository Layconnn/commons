import {
  type PollConvertDraft,
  type PollView,
  createPollInputSchema,
  pollRefInputSchema,
  votePollInputSchema,
} from "@repo/validators/poll";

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

// Polls (real time TDD, APIs; FRD FR-35 to FR-40). Budgets from NFR-9: poll
// create 20, vote 120 per member per minute.
// Registered by row 1 with final inputs, budgets and output types; row 6
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const pollRouter = createTRPCRouter({
  create: limited("poll.create", 20).input(createPollInputSchema).mutation(() => execute<PollView>(notBuiltYet)),
  get: limited("poll.get", 240).input(pollRefInputSchema).query(() => execute<PollView>(notBuiltYet)),
  vote: limited("poll.vote", 120).input(votePollInputSchema).mutation(() => execute<PollView>(notBuiltYet)),
  close: limited("poll.close", 30).input(pollRefInputSchema).mutation(() => execute<PollView>(notBuiltYet)),
  convertDraft: limited("poll.convertDraft", 60).input(pollRefInputSchema).query(() => execute<PollConvertDraft>(notBuiltYet)),
});
