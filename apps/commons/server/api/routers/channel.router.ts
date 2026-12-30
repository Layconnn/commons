import {
  addChannelMembersInputSchema,
  browseChannelsInputSchema,
  channelCreationPolicyInputSchema,
  channelMembersInputSchema,
  channelRefInputSchema,
  createChannelInputSchema,
  removeChannelMemberInputSchema,
  setChannelCreationPolicyInputSchema,
  updateChannelInputSchema,
} from "@repo/validators/conversation";

import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { channelService } from "../../services/channel.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Channels (real time TDD, APIs; FRD FR-1 to FR-10). Who may do what is
// checked in the service (FRD Permissions, NFR-7); channel changes share the
// 30 a minute budget (NFR-9).
export const channelRouter = createTRPCRouter({
  create: limited("channel.create", 30).input(createChannelInputSchema).mutation(({ ctx, input }) => execute(() => channelService.create(ctx.user.id, input))),
  browse: limited("channel.browse", 120).input(browseChannelsInputSchema).query(({ ctx, input }) => execute(() => channelService.browse(ctx.user.id, input))),
  join: limited("channel.join", 30).input(channelRefInputSchema).mutation(({ ctx, input }) => execute(() => channelService.join(ctx.user.id, input))),
  leave: limited("channel.leave", 30).input(channelRefInputSchema).mutation(({ ctx, input }) => execute(() => channelService.leave(ctx.user.id, input))),
  addMembers: limited("channel.addMembers", 30).input(addChannelMembersInputSchema).mutation(({ ctx, input }) => execute(() => channelService.addMembers(ctx.user.id, input))),
  removeMember: limited("channel.removeMember", 30).input(removeChannelMemberInputSchema).mutation(({ ctx, input }) => execute(() => channelService.removeMember(ctx.user.id, input))),
  members: limited("channel.members", 120).input(channelMembersInputSchema).query(({ ctx, input }) => execute(() => channelService.members(ctx.user.id, input))),
  update: limited("channel.update", 30).input(updateChannelInputSchema).mutation(({ ctx, input }) => execute(() => channelService.update(ctx.user.id, input))),
  archive: limited("channel.archive", 30).input(channelRefInputSchema).mutation(({ ctx, input }) => execute(() => channelService.archive(ctx.user.id, input))),
  unarchive: limited("channel.unarchive", 30).input(channelRefInputSchema).mutation(({ ctx, input }) => execute(() => channelService.unarchive(ctx.user.id, input))),
  creationPolicy: limited("channel.creationPolicy", 120).input(channelCreationPolicyInputSchema).query(({ ctx, input }) => execute(() => channelService.creationPolicy(ctx.user.id, input))),
  setCreationPolicy: limited("channel.setCreationPolicy", 30).input(setChannelCreationPolicyInputSchema).mutation(({ ctx, input }) => execute(() => channelService.setCreationPolicy(ctx.user.id, input))),
});
