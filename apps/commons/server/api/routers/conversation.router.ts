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

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { conversationService } from "../../services/conversation.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Conversations: the sidebar's summaries, read state and levels (real time
// TDD, APIs; FRD FR-10, FR-14, FR-24, FR-25). Access is checked in the
// service through requireConversation; private conversations answer
// NOT_FOUND to anyone outside them.
export const conversationRouter = createTRPCRouter({
  list: limited("conversation.list", 240).input(listConversationsInputSchema).query(({ ctx, input }) => execute<ConversationSummary[]>(() => conversationService.list(ctx.user.id, input))),
  get: limited("conversation.get", 240).input(getConversationInputSchema).query(({ ctx, input }) => execute<ConversationDetail>(() => conversationService.get(ctx.user.id, input))),
  markRead: limited("conversation.markRead", 240).input(markConversationReadInputSchema).mutation(({ ctx, input }) => execute(() => conversationService.markRead(ctx.user.id, input))),
  markUnread: limited("conversation.markUnread", 60).input(markConversationUnreadInputSchema).mutation(({ ctx, input }) => execute(() => conversationService.markUnread(ctx.user.id, input))),
  setNotifyLevel: limited("conversation.setNotifyLevel", 30).input(setConversationNotifyLevelInputSchema).mutation(({ ctx, input }) => execute(() => conversationService.setNotifyLevel(ctx.user.id, input))),
  hide: limited("conversation.hide", 30).input(hideConversationInputSchema).mutation(({ ctx, input }) => execute(() => conversationService.hide(ctx.user.id, input))),
});
