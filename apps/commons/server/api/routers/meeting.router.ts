import {
  type MeetingItems,
  type MeetingProposeResult,
  meetingItemsInputSchema,
  meetingProposeInputSchema,
  meetingSetFollowUpInputSchema,
} from "@repo/validators/meeting";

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

// Meeting notes to decisions (knowledge TDD, APIs; FRD FR-64 to FR-68).
// Budget from NFR-9: propose from notes 20 per member per minute.
// Registered by row 1 with final inputs, budgets and output types; row 11
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const meetingRouter = createTRPCRouter({
  items: limited("meeting.items", 240).input(meetingItemsInputSchema).query(() => execute<MeetingItems>(notBuiltYet)),
  propose: limited("meeting.propose", 20).input(meetingProposeInputSchema).mutation(() => execute<MeetingProposeResult>(notBuiltYet)),
  setFollowUp: limited("meeting.setFollowUp", 60).input(meetingSetFollowUpInputSchema).mutation(() => execute<{ ok: true }>(notBuiltYet)),
});
