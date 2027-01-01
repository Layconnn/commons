import type { Prisma } from "../../app/generated/prisma/client";
import { AppError } from "../errors/app-error";

// Owning teams on decisions and tasks (H7 FR-12), shared by the decision and
// task services before the teams service exists (row 2 owns server/teams/*).

type Db = Prisma.TransactionClient;

export const TEAM_NOT_AVAILABLE = "Choose an active team of this workspace.";

// An active team of the workspace, or BAD_REQUEST. null and undefined pass through.
export async function assertActiveTeam(db: Db, workspaceId: string, teamId: string | null | undefined): Promise<string | null | undefined> {
  if (!teamId) return teamId;
  const team = await db.team.findFirst({ where: { id: teamId, workspaceId, archivedAt: null }, select: { id: true } });
  if (!team) throw new AppError("BAD_REQUEST", TEAM_NOT_AVAILABLE);
  return team.id;
}
