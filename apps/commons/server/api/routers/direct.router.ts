import {
  directCandidatesInputSchema,
  leaveGroupInputSchema,
  openDirectInputSchema,
} from "@repo/validators/conversation";
import { sendFirstDirectInputSchema } from "@repo/validators/message";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { directService } from "../../services/direct.service";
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
// Conversations are private: their conversation.changed notices go only to
// participants' own channels (server/realtime/audience.ts).
export const directRouter = createTRPCRouter({
  open: limited("direct.open", 60).input(openDirectInputSchema).mutation(({ ctx, input }) =>
    execute(() => directService.open(ctx.user.id, input, ctx.requestId)),
  ),
  sendFirst: limited("direct.sendFirst", 20).input(sendFirstDirectInputSchema).mutation(({ ctx, input }) =>
    execute(() => directService.sendFirst(ctx.user.id, input, ctx.requestId)),
  ),
  candidates: limited("direct.candidates", 120).input(directCandidatesInputSchema).query(({ ctx, input }) =>
    execute(() => directService.candidates(ctx.user.id, input, ctx.requestId)),
  ),
  leave: limited("direct.leave", 30).input(leaveGroupInputSchema).mutation(({ ctx, input }) =>
    execute(() => directService.leave(ctx.user.id, input, ctx.requestId)),
  ),
});
