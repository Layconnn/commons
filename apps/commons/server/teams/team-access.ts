import type { Prisma } from "../../app/generated/prisma/client";
import { prisma } from "../db/prisma";
import type { FullRole } from "../enterprise/membership";
import { AppError } from "../errors/app-error";
import { getMembershipRole, requireWorkspaceAction } from "../services/workspace.access";
import { WORKSPACE_ACTIONS } from "../services/workspace.permissions";

// Who may see and change a team (H7 FRD, Permissions). Every full member sees
// teams; a guest or a stranger hears NOT_FOUND. MANAGE_TEAMS creates, edits
// and archives; a team's leads also manage its members.

type Tx = Prisma.TransactionClient;

export const TEAM_NOT_FOUND = "Team not found.";
export const TEAM_ARCHIVED = "This team is archived. Restore it first.";

const teamRow = { id: true, workspaceId: true, name: true, handle: true, description: true, archivedAt: true } satisfies Prisma.TeamSelect;
export type TeamRow = Prisma.TeamGetPayload<{ select: typeof teamRow }>;

export async function requireTeam(userId: string, teamId: string): Promise<{ team: TeamRow; role: FullRole }> {
  const team = await prisma.team.findUnique({ where: { id: teamId }, select: teamRow });
  const role = team ? await getMembershipRole(team.workspaceId, userId) : null;
  if (!team || !role) throw new AppError("NOT_FOUND", TEAM_NOT_FOUND);
  return { team, role };
}

export async function requireTeamManager(userId: string, teamId: string, requestId: string): Promise<TeamRow> {
  const { team } = await requireTeam(userId, teamId);
  await requireWorkspaceAction(team.workspaceId, userId, WORKSPACE_ACTIONS.MANAGE_TEAMS, requestId);
  return team;
}

export async function isTeamLead(userId: string, teamId: string): Promise<boolean> {
  return Boolean(await prisma.teamMember.findFirst({ where: { teamId, userId, isLead: true }, select: { userId: true } }));
}

export async function requireTeamMemberManager(userId: string, teamId: string, requestId: string): Promise<TeamRow> {
  const { team } = await requireTeam(userId, teamId);
  if (!(await isTeamLead(userId, teamId))) await requireWorkspaceAction(team.workspaceId, userId, WORKSPACE_ACTIONS.MANAGE_TEAMS, requestId);
  return team;
}

// The team held through commit, so changes to it apply one at a time.
export async function lockTeam(tx: Tx, teamId: string): Promise<TeamRow> {
  await tx.$queryRaw`SELECT "id" FROM "Team" WHERE "id" = ${teamId} FOR UPDATE`;
  const team = await tx.team.findUnique({ where: { id: teamId }, select: teamRow });
  if (!team) throw new AppError("NOT_FOUND", TEAM_NOT_FOUND);
  return team;
}
