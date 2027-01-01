import {
  addTeamMembersInputSchema,
  createTeamInputSchema,
  getTeamInputSchema,
  listTeamsInputSchema,
  mentionableTeamsInputSchema,
  removeTeamMemberInputSchema,
  setTeamArchivedInputSchema,
  setTeamLeadInputSchema,
  teamChannelInputSchema,
  teamMembershipsInputSchema,
  teamOwnedInputSchema,
  teamsInChannelInputSchema,
  updateTeamInputSchema,
} from "@repo/validators/enterprise";

import { RATES } from "../../../lib/enterprise/limits";
import { execute } from "../../errors/app-error";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { teamService } from "../../teams/team.service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Teams (H7 TDD, APIs; FRD FR-7 to FR-13).
// Access is checked in the service: every full member reads, MANAGE_TEAMS and a
// team's leads change, channel stewards add a team to their channel.

export const teamRouter = createTRPCRouter({
  list: limited("team.list", RATES.read).input(listTeamsInputSchema).query(({ ctx, input }) => execute(() => teamService.list(ctx.user.id, input))),
  get: limited("team.get", RATES.read).input(getTeamInputSchema).query(({ ctx, input }) => execute(() => teamService.get(ctx.user.id, input))),
  create: limited("team.change", RATES.teamChange).input(createTeamInputSchema).mutation(({ ctx, input }) => execute(() => teamService.create(ctx.user.id, input, { requestId: ctx.requestId }))),
  update: limited("team.change", RATES.teamChange).input(updateTeamInputSchema).mutation(({ ctx, input }) => execute(() => teamService.update(ctx.user.id, input, { requestId: ctx.requestId }))),
  setArchived: limited("team.change", RATES.teamChange).input(setTeamArchivedInputSchema).mutation(({ ctx, input }) => execute(() => teamService.setArchived(ctx.user.id, input, { requestId: ctx.requestId }))),
  addMembers: limited("team.change", RATES.teamChange).input(addTeamMembersInputSchema).mutation(({ ctx, input }) => execute(() => teamService.addMembers(ctx.user.id, input, { requestId: ctx.requestId }))),
  removeMember: limited("team.change", RATES.teamChange).input(removeTeamMemberInputSchema).mutation(({ ctx, input }) => execute(() => teamService.removeMember(ctx.user.id, input, { requestId: ctx.requestId }))),
  setLead: limited("team.change", RATES.teamChange).input(setTeamLeadInputSchema).mutation(({ ctx, input }) => execute(() => teamService.setLead(ctx.user.id, input, { requestId: ctx.requestId }))),
  mentionable: limited("team.mentionable", RATES.mentionSearch).input(mentionableTeamsInputSchema).query(({ ctx, input }) => execute(() => teamService.mentionable(ctx.user.id, input))),
  addToChannel: limited("team.change", RATES.teamChange).input(teamChannelInputSchema).mutation(({ ctx, input }) => execute(() => teamService.addToChannel(ctx.user.id, input))),
  removeFromChannel: limited("team.change", RATES.teamChange).input(teamChannelInputSchema).mutation(({ ctx, input }) => execute(() => teamService.removeFromChannel(ctx.user.id, input))),
  owned: limited("team.owned", RATES.read).input(teamOwnedInputSchema).query(({ ctx, input }) => execute(() => teamService.owned(ctx.user.id, input))),
  memberships: limited("team.memberships", RATES.read).input(teamMembershipsInputSchema).query(({ ctx, input }) => execute(() => teamService.memberships(ctx.user.id, input))),
  inChannel: limited("team.inChannel", RATES.read).input(teamsInChannelInputSchema).query(({ ctx, input }) => execute(() => teamService.inChannel(ctx.user.id, input))),
});
