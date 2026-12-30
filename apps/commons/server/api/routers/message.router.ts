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

// Messages (real time TDD, APIs; FRD FR-16 to FR-27). Budgets from NFR-9:
// send 60, edit and delete 60, react 120 per member per minute.
// Registered by row 1 with final inputs, budgets and output types; row 3
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const messageRouter = createTRPCRouter({
  list: limited("message.list", 240).input(listMessagesInputSchema).query(() => execute<MessagePage>(notBuiltYet)),
  since: limited("message.since", 600).input(messagesSinceInputSchema).query(() => execute<MessageItem[]>(notBuiltYet)),
  get: limited("message.get", 240).input(messageRefInputSchema).query(() => execute<MessageItem>(notBuiltYet)),
  send: limited("message.send", 60).input(sendMessageInputSchema).mutation(() => execute<MessageItem>(notBuiltYet)),
  edit: limited("message.edit", 60).input(editMessageInputSchema).mutation(() => execute<MessageItem>(notBuiltYet)),
  delete: limited("message.delete", 60).input(messageRefInputSchema).mutation(() => execute(notBuiltYet)),
  history: limited("message.history", 120).input(messageRefInputSchema).query(() => execute<MessageRevisionItem[]>(notBuiltYet)),
  react: limited("message.react", 120).input(reactToMessageInputSchema).mutation(() => execute(notBuiltYet)),
  moveToDiscussion: limited("message.moveToDiscussion", 20).input(moveToDiscussionInputSchema).mutation(() => execute<{ discussionId: string }>(notBuiltYet)),
});
