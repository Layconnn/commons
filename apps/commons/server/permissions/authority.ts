import type { Prisma } from "../../app/generated/prisma/client";

// The team behind a "grant:team:<id>" authority (H7 FR-18): its name for the
// decision record and for the activity event written when it was used.

type Db = Prisma.TransactionClient;
const TEAM_GRANT = "grant:team:";

export async function authorityTeam(db: Db, authority: string | null): Promise<{ id: string; name: string } | null> {
  if (!authority?.startsWith(TEAM_GRANT)) return null;
  return db.team.findUnique({ where: { id: authority.slice(TEAM_GRANT.length) }, select: { id: true, name: true } });
}

// What DECISION_FINALIZED and DECISION_SUPERSEDED record: the authority, and
// the team's name at the time.
export async function authoritySummary(db: Db, authority: string): Promise<{ authority: string; authorityTeam?: string }> {
  const team = await authorityTeam(db, authority);
  return { authority, ...(team ? { authorityTeam: team.name } : {}) };
}
