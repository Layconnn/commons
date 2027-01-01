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
  teamOwnedInputSchema,
  updateTeamInputSchema,
  type TeamMentionItem,
  type TeamOwnedPage,
  type TeamSummary,
  type TeamView,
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

// Teams (H7 TDD, APIs; FRD FR-7 to FR-13).
// Registered by row 1 with final inputs, budgets and output types; row 2
// replaces each notBuiltYet with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const teamRouter = createTRPCRouter({
  list: limited("team.list", RATES.read).input(listTeamsInputSchema).query(() => execute<TeamSummary[]>(notBuiltYet)),
  get: limited("team.get", RATES.read).input(getTeamInputSchema).query(() => execute<TeamView>(notBuiltYet)),
  create: limited("team.change", RATES.teamChange).input(createTeamInputSchema).mutation(() => execute<TeamSummary>(notBuiltYet)),
  update: limited("team.change", RATES.teamChange).input(updateTeamInputSchema).mutation(() => execute<TeamSummary>(notBuiltYet)),
  setArchived: limited("team.change", RATES.teamChange).input(setTeamArchivedInputSchema).mutation(() => execute<TeamSummary>(notBuiltYet)),
  addMembers: limited("team.change", RATES.teamChange).input(addTeamMembersInputSchema).mutation(() => execute<{ added: number }>(notBuiltYet)),
  removeMember: limited("team.change", RATES.teamChange).input(removeTeamMemberInputSchema).mutation(() => execute<{ success: true }>(notBuiltYet)),
  setLead: limited("team.change", RATES.teamChange).input(setTeamLeadInputSchema).mutation(() => execute<{ success: true }>(notBuiltYet)),
  mentionable: limited("team.mentionable", RATES.mentionSearch).input(mentionableTeamsInputSchema).query(() => execute<TeamMentionItem[]>(notBuiltYet)),
  addToChannel: limited("team.change", RATES.teamChange).input(teamChannelInputSchema).mutation(() => execute<{ added: number }>(notBuiltYet)),
  removeFromChannel: limited("team.change", RATES.teamChange).input(teamChannelInputSchema).mutation(() => execute<{ removed: number }>(notBuiltYet)),
  owned: limited("team.owned", RATES.read).input(teamOwnedInputSchema).query(() => execute<TeamOwnedPage>(notBuiltYet)),
});
