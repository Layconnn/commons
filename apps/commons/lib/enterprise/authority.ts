// How a decision was finalized, in words (H7 FR-18): "role:ADMIN" is
// "Admin"; row 3 adds "(Architecture team grant)" for team grants.
const ROLE_NAMES: Readonly<Record<string, string>> = { OWNER: "Owner", ADMIN: "Admin", MEMBER: "Member" };

export type AuthorityTeams = ReadonlyArray<{ id: string; name: string }>;

// Null when nothing was recorded (decisions finalized before H7).
export function authorityLabel(authority: string | null | undefined, teams: AuthorityTeams = []): string | null {
  void teams;
  if (!authority) return null;
  if (authority.startsWith("role:")) return ROLE_NAMES[authority.slice("role:".length)] ?? null;
  return null;
}
