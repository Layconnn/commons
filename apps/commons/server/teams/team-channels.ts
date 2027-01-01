import type { Prisma } from "../../app/generated/prisma/client";

// Teams in channels (H7 TDD, Teams; FRD FR-11). Called by the team service
// when members are added or removed, and by workspace removal for
// memberships joined through a team. Row 1 ships a no-op; row 2 fills it:
// join missing team members to the team's channels (viaTeamId), remove
// members whose only path was this team.
type Db = Prisma.TransactionClient;

export async function syncTeamChannels(db: Db, teamId: string, change: { added: readonly string[]; removed: readonly string[] }): Promise<void> {
  void db; void teamId; void change;
}
