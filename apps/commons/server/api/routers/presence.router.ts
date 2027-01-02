import {
  presenceListInputSchema,
  presenceStatusesInputSchema,
  setAwayInputSchema,
  setDndInputSchema,
  setPresenceInputSchema,
  setStatusInputSchema,
  typingInputSchema,
} from "@repo/validators/presence";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { presenceService } from "../../services/presence.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Presence, do not disturb, status and typing (real time TDD, APIs; FRD
// FR-30 to FR-34). Typing: 30 per member per minute (NFR-9), and the server's
// SET NX EX 3 throttle (NFR-10). Reads check workspace membership and typing
// checks the conversation in the service; the rest change only the caller.
export const presenceRouter = createTRPCRouter({
  set: limited("presence.set", 60).input(setPresenceInputSchema).mutation(({ ctx, input }) =>
    execute(() => presenceService.set(ctx.user.id, input)),
  ),
  list: limited("presence.list", 120).input(presenceListInputSchema).query(({ ctx, input }) =>
    execute(() => presenceService.list(ctx.user.id, input)),
  ),
  statuses: limited("presence.statuses", 120).input(presenceStatusesInputSchema).query(({ ctx, input }) =>
    execute(() => presenceService.statuses(ctx.user.id, input)),
  ),
  // The caller's own status, do not disturb and away (the account menu).
  mine: limited("presence.mine", 120).query(({ ctx }) =>
    execute(() => presenceService.mine(ctx.user.id)),
  ),
  setStatus: limited("presence.setStatus", 30).input(setStatusInputSchema).mutation(({ ctx, input }) =>
    execute(() => presenceService.setStatus(ctx.user.id, input)),
  ),
  clearStatus: limited("presence.clearStatus", 30).mutation(({ ctx }) =>
    execute(() => presenceService.clearStatus(ctx.user.id)),
  ),
  setDnd: limited("presence.setDnd", 30).input(setDndInputSchema).mutation(({ ctx, input }) =>
    execute(() => presenceService.setDnd(ctx.user.id, input)),
  ),
  setAway: limited("presence.setAway", 30).input(setAwayInputSchema).mutation(({ ctx, input }) =>
    execute(() => presenceService.setAway(ctx.user.id, input)),
  ),
  typing: limited("presence.typing", 30).input(typingInputSchema).mutation(({ ctx, input }) =>
    execute(() => presenceService.typing(ctx.user.id, input)),
  ),
});
