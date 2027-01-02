// How a decision was finalized, in words (H7 FR-18): "role:ADMIN" is
// "Admin", "grant:person" a "personal grant", and "grant:team:<id>" an
// "Architecture team grant".
const ROLE_NAMES: Readonly<Record<string, string>> = { OWNER: "Owner", ADMIN: "Admin", MEMBER: "Member" };
const TEAM_GRANT = "grant:team:";

export type AuthorityTeams = ReadonlyArray<{ id: string; name: string }>;

function teamGrant(name: string | undefined): string {
  if (!name) return "team grant";
  return /\bteam$/i.test(name) ? `${name} grant` : `${name} team grant`;
}

// Null when nothing was recorded (decisions finalized before H7).
export function authorityLabel(authority: string | null | undefined, teams: AuthorityTeams = []): string | null {
  if (!authority) return null;
  if (authority.startsWith("role:")) return ROLE_NAMES[authority.slice("role:".length)] ?? null;
  if (authority === "grant:person") return "personal grant";
  if (authority.startsWith(TEAM_GRANT)) return teamGrant(teams.find((team) => team.id === authority.slice(TEAM_GRANT.length))?.name);
  return null;
}

// The same from a DECISION_FINALIZED or DECISION_SUPERSEDED activity summary,
// which keeps the team's name at the time.
export function authorityFromSummary(summary: Readonly<Record<string, unknown>> | null | undefined): string | null {
  const authority = typeof summary?.authority === "string" ? summary.authority : null;
  const name = typeof summary?.authorityTeam === "string" ? summary.authorityTeam : null;
  return authorityLabel(authority, authority?.startsWith(TEAM_GRANT) && name ? [{ id: authority.slice(TEAM_GRANT.length), name }] : []);
}
