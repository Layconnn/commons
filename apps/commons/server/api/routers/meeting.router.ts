import {
  meetingItemsInputSchema,
  meetingProposeInputSchema,
  meetingSetFollowUpInputSchema,
} from "@repo/validators/meeting";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { meetingService } from "../../services/meeting.service";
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
export const meetingRouter = createTRPCRouter({
  items: limited("meeting.items", 240).input(meetingItemsInputSchema).query(({ ctx, input }) =>
    execute(() => meetingService.items(ctx.user.id, input)),
  ),
  propose: limited("meeting.propose", 20).input(meetingProposeInputSchema).mutation(({ ctx, input }) =>
    execute(() => meetingService.propose(ctx.user.id, input)),
  ),
  setFollowUp: limited("meeting.setFollowUp", 60).input(meetingSetFollowUpInputSchema).mutation(({ ctx, input }) =>
    execute(() => meetingService.setFollowUp(ctx.user.id, input)),
  ),
});
