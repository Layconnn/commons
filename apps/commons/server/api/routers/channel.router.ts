import {
  type ChannelBrowseItem,
  type ChannelCreationPolicy,
  type ChannelMemberItem,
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

// Channels (real time TDD, APIs; FRD FR-1 to FR-10).
// Registered by row 1 with final inputs, budgets and output types; row 2
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const channelRouter = createTRPCRouter({
  create: limited("channel.create", 30).input(createChannelInputSchema).mutation(() => execute(notBuiltYet)),
  browse: limited("channel.browse", 120).input(browseChannelsInputSchema).query(() => execute<ChannelBrowseItem[]>(notBuiltYet)),
  join: limited("channel.join", 30).input(channelRefInputSchema).mutation(() => execute(notBuiltYet)),
  leave: limited("channel.leave", 30).input(channelRefInputSchema).mutation(() => execute(notBuiltYet)),
  addMembers: limited("channel.addMembers", 30).input(addChannelMembersInputSchema).mutation(() => execute(notBuiltYet)),
  removeMember: limited("channel.removeMember", 30).input(removeChannelMemberInputSchema).mutation(() => execute(notBuiltYet)),
  members: limited("channel.members", 120).input(channelMembersInputSchema).query(() => execute<ChannelMemberItem[]>(notBuiltYet)),
  update: limited("channel.update", 30).input(updateChannelInputSchema).mutation(() => execute(notBuiltYet)),
  archive: limited("channel.archive", 30).input(channelRefInputSchema).mutation(() => execute(notBuiltYet)),
  unarchive: limited("channel.unarchive", 30).input(channelRefInputSchema).mutation(() => execute(notBuiltYet)),
  creationPolicy: limited("channel.creationPolicy", 120).input(channelCreationPolicyInputSchema).query(() => execute<{ policy: ChannelCreationPolicy; canCreate: boolean; canChange: boolean }>(notBuiltYet)),
  setCreationPolicy: limited("channel.setCreationPolicy", 30).input(setChannelCreationPolicyInputSchema).mutation(() => execute(notBuiltYet)),
});
