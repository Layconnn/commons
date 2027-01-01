import {
  addGuestGrantInputSchema,
  guestGrantTargetsInputSchema,
  guestMemberInputSchema,
  inviteGuestInputSchema,
  listGuestsInputSchema,
  removeGuestGrantInputSchema,
  setGuestExpiryInputSchema,
  sharedWithMeInputSchema,
  type GuestGrantTarget,
  type GuestGrantView,
  type GuestInviteResult,
  type GuestView,
  type PendingGuestInviteView,
  type SharedWithMeView,
} from "@repo/validators/enterprise";

import { RATES } from "../../../lib/enterprise/limits";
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

// Guests (H7 TDD, APIs; FRD FR-20 to FR-26). sharedWithMe is the only read a
// guest may call about the workspace itself.
// Registered by row 1 with final inputs, budgets and output types; row 4
// replaces each notBuiltYet with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const guestRouter = createTRPCRouter({
  list: limited("guest.list", RATES.read).input(listGuestsInputSchema).query(() => execute<{ guests: GuestView[]; pending: PendingGuestInviteView[] }>(notBuiltYet)),
  invite: limited("guest.invite", RATES.guestInvite).input(inviteGuestInputSchema).mutation(() => execute<GuestInviteResult>(notBuiltYet)),
  addGrant: limited("guest.grant", RATES.guestGrant).input(addGuestGrantInputSchema).mutation(() => execute<GuestGrantView>(notBuiltYet)),
  removeGrant: limited("guest.grant", RATES.guestGrant).input(removeGuestGrantInputSchema).mutation(() => execute<{ success: true }>(notBuiltYet)),
  setExpiry: limited("guest.grant", RATES.guestGrant).input(setGuestExpiryInputSchema).mutation(() => execute<{ expiresAt: Date | null }>(notBuiltYet)),
  promote: limited("guest.grant", RATES.guestGrant).input(guestMemberInputSchema).mutation(() => execute<{ success: true }>(notBuiltYet)),
  remove: limited("guest.grant", RATES.guestGrant).input(guestMemberInputSchema).mutation(() => execute<{ success: true }>(notBuiltYet)),
  sharedWithMe: limited("guest.sharedWithMe", RATES.read).input(sharedWithMeInputSchema).query(() => execute<SharedWithMeView>(notBuiltYet)),
  grantTargets: limited("guest.grantTargets", RATES.mentionSearch).input(guestGrantTargetsInputSchema).query(() => execute<GuestGrantTarget[]>(notBuiltYet)),
});
