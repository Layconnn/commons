import {
  addGuestGrantInputSchema,
  guestGrantTargetsInputSchema,
  guestLabelsInputSchema,
  guestMemberInputSchema,
  inviteGuestInputSchema,
  listGuestsInputSchema,
  removeGuestGrantInputSchema,
  revokeGuestInviteInputSchema,
  setGuestExpiryInputSchema,
  sharedWithMeInputSchema,
} from "@repo/validators/enterprise";

import { RATES } from "../../../lib/enterprise/limits";
import { execute } from "../../errors/app-error";
import { guestService } from "../../guests/guest.service";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { clientOf } from "../../services/session.service";
import { createTRPCRouter, protectedProcedure, type TRPCContext } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// The device and address the admin audit keeps with each change (FR-4).
const contextOf = (ctx: Pick<TRPCContext, "requestId" | "headers" | "ip">) => ({ requestId: ctx.requestId, client: { device: clientOf(ctx.headers).device, ip: ctx.ip } });

// Guests (H7 TDD, APIs; FRD FR-20 to FR-26). sharedWithMe and labels are the
// only reads about the workspace itself that a guest may call.
export const guestRouter = createTRPCRouter({
  list: limited("guest.list", RATES.read).input(listGuestsInputSchema).query(({ ctx, input }) => execute(() => guestService.list(ctx.user.id, input, contextOf(ctx)))),
  invite: limited("guest.invite", RATES.guestInvite).input(inviteGuestInputSchema).mutation(({ ctx, input }) => execute(() => guestService.invite(ctx.user.id, input, contextOf(ctx)))),
  revokeInvite: limited("guest.grant", RATES.guestGrant).input(revokeGuestInviteInputSchema).mutation(({ ctx, input }) => execute(() => guestService.revokeInvite(ctx.user.id, input, contextOf(ctx)))),
  addGrant: limited("guest.grant", RATES.guestGrant).input(addGuestGrantInputSchema).mutation(({ ctx, input }) => execute(() => guestService.addGrant(ctx.user.id, input, contextOf(ctx)))),
  removeGrant: limited("guest.grant", RATES.guestGrant).input(removeGuestGrantInputSchema).mutation(({ ctx, input }) => execute(() => guestService.removeGrant(ctx.user.id, input, contextOf(ctx)))),
  setExpiry: limited("guest.grant", RATES.guestGrant).input(setGuestExpiryInputSchema).mutation(({ ctx, input }) => execute(() => guestService.setExpiry(ctx.user.id, input, contextOf(ctx)))),
  promote: limited("guest.grant", RATES.guestGrant).input(guestMemberInputSchema).mutation(({ ctx, input }) => execute(() => guestService.promote(ctx.user.id, input, contextOf(ctx)))),
  remove: limited("guest.grant", RATES.guestGrant).input(guestMemberInputSchema).mutation(({ ctx, input }) => execute(() => guestService.remove(ctx.user.id, input, contextOf(ctx)))),
  sharedWithMe: limited("guest.sharedWithMe", RATES.read).input(sharedWithMeInputSchema).query(({ ctx, input }) => execute(() => guestService.sharedWithMe(ctx.user.id, input))),
  labels: limited("guest.labels", RATES.read).input(guestLabelsInputSchema).query(({ ctx, input }) => execute(() => guestService.labels(ctx.user.id, input))),
  grantTargets: limited("guest.grantTargets", RATES.mentionSearch).input(guestGrantTargetsInputSchema).query(({ ctx, input }) => execute(() => guestService.grantTargets(ctx.user.id, input, contextOf(ctx)))),
});
