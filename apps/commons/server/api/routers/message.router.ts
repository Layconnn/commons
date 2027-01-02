import {
  type MessageItem,
  type MessagePage,
  type MessageRevisionItem,
  editMessageInputSchema,
  listMessagesInputSchema,
  messageRefInputSchema,
  messagesSinceInputSchema,
  moveToDiscussionInputSchema,
  reactToMessageInputSchema,
  sendMessageInputSchema,
} from "@repo/validators/message";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { messageService, type SentMessage } from "../../services/message.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Messages (real time TDD, APIs; FRD FR-16 to FR-27). Budgets from NFR-9:
// send 60, edit and delete 60, react 120 per member per minute. Access is
// checked in the service through requireConversation.
export const messageRouter = createTRPCRouter({
  list: limited("message.list", 240).input(listMessagesInputSchema).query(({ ctx, input }) => execute<MessagePage>(() => messageService.list(ctx.user.id, input))),
  since: limited("message.since", 600).input(messagesSinceInputSchema).query(({ ctx, input }) => execute<MessageItem[]>(() => messageService.since(ctx.user.id, input))),
  get: limited("message.get", 240).input(messageRefInputSchema).query(({ ctx, input }) => execute<MessageItem>(() => messageService.get(ctx.user.id, input))),
  send: limited("message.send", 60).input(sendMessageInputSchema).mutation(({ ctx, input }) => execute<SentMessage>(() => messageService.send(ctx.user.id, input))),
  edit: limited("message.edit", 60).input(editMessageInputSchema).mutation(({ ctx, input }) => execute<MessageItem>(() => messageService.edit(ctx.user.id, input))),
  delete: limited("message.delete", 60).input(messageRefInputSchema).mutation(({ ctx, input }) => execute(() => messageService.delete(ctx.user.id, input))),
  history: limited("message.history", 120).input(messageRefInputSchema).query(({ ctx, input }) => execute<MessageRevisionItem[]>(() => messageService.history(ctx.user.id, input))),
  react: limited("message.react", 120).input(reactToMessageInputSchema).mutation(({ ctx, input }) => execute(() => messageService.react(ctx.user.id, input))),
  moveToDiscussion: limited("message.moveToDiscussion", 20).input(moveToDiscussionInputSchema).mutation(({ ctx, input }) => execute<{ discussionId: string }>(() => messageService.moveToDiscussion(ctx.user.id, input, { requestId: ctx.requestId }))),
});
