import {
  type ConversationPerson,
  type DirectOpenResult,
  directCandidatesInputSchema,
  openDirectInputSchema,
} from "@repo/validators/conversation";
import {
  type MessageItem,
  sendFirstDirectInputSchema,
} from "@repo/validators/message";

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

// Direct and group messages (real time TDD, APIs; FRD FR-11 to FR-15).
// Creating a conversation is budgeted at 20 per member per minute (NFR-9).
// Registered by row 1 with final inputs, budgets and output types; row 4
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const directRouter = createTRPCRouter({
  open: limited("direct.open", 60).input(openDirectInputSchema).mutation(() => execute<DirectOpenResult>(notBuiltYet)),
  sendFirst: limited("direct.sendFirst", 20).input(sendFirstDirectInputSchema).mutation(() => execute<{ conversationId: string; message: MessageItem }>(notBuiltYet)),
  candidates: limited("direct.candidates", 120).input(directCandidatesInputSchema).query(() => execute<Array<ConversationPerson & { self: boolean }>>(notBuiltYet)),
});
