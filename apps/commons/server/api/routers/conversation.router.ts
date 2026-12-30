import {
  type ConversationDetail,
  type ConversationSummary,
  getConversationInputSchema,
  hideConversationInputSchema,
  listConversationsInputSchema,
  markConversationReadInputSchema,
  markConversationUnreadInputSchema,
  setConversationNotifyLevelInputSchema,
} from "@repo/validators/conversation";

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

// Conversations: the sidebar's summaries, read state and levels (real time
// TDD, APIs; FRD FR-10, FR-14, FR-24, FR-25).
// Registered by row 1 with final inputs, budgets and output types; row 3
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const conversationRouter = createTRPCRouter({
  list: limited("conversation.list", 240).input(listConversationsInputSchema).query(() => execute<ConversationSummary[]>(notBuiltYet)),
  get: limited("conversation.get", 240).input(getConversationInputSchema).query(() => execute<ConversationDetail>(notBuiltYet)),
  markRead: limited("conversation.markRead", 240).input(markConversationReadInputSchema).mutation(() => execute(notBuiltYet)),
  markUnread: limited("conversation.markUnread", 60).input(markConversationUnreadInputSchema).mutation(() => execute(notBuiltYet)),
  setNotifyLevel: limited("conversation.setNotifyLevel", 30).input(setConversationNotifyLevelInputSchema).mutation(() => execute(notBuiltYet)),
  hide: limited("conversation.hide", 30).input(hideConversationInputSchema).mutation(() => execute(notBuiltYet)),
});
