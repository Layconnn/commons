import {
  type MemberStatus,
  type PresenceState,
  presenceListInputSchema,
  presenceStatusesInputSchema,
  setAwayInputSchema,
  setDndInputSchema,
  setPresenceInputSchema,
  setStatusInputSchema,
  typingInputSchema,
} from "@repo/validators/presence";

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

// Presence, do not disturb, status and typing (real time TDD, APIs; FRD
// FR-30 to FR-34). Typing: 30 per member per minute (NFR-9), and the server's
// SET NX EX 3 throttle (NFR-10).
// Registered by row 1 with final inputs, budgets and output types; row 5
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const presenceRouter = createTRPCRouter({
  set: limited("presence.set", 60).input(setPresenceInputSchema).mutation(() => execute(notBuiltYet)),
  list: limited("presence.list", 120).input(presenceListInputSchema).query(() => execute<PresenceState[]>(notBuiltYet)),
  statuses: limited("presence.statuses", 120).input(presenceStatusesInputSchema).query(() => execute<MemberStatus[]>(notBuiltYet)),
  setStatus: limited("presence.setStatus", 30).input(setStatusInputSchema).mutation(() => execute(notBuiltYet)),
  clearStatus: limited("presence.clearStatus", 30).mutation(() => execute(notBuiltYet)),
  setDnd: limited("presence.setDnd", 30).input(setDndInputSchema).mutation(() => execute(notBuiltYet)),
  setAway: limited("presence.setAway", 30).input(setAwayInputSchema).mutation(() => execute(notBuiltYet)),
  typing: limited("presence.typing", 30).input(typingInputSchema).mutation(() => execute(notBuiltYet)),
});
