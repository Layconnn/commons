import type { CapabilityExplainRow, CapabilityReason } from "@repo/validators/enterprise";

// Why a person may use a capability, in words (H7 FR-19, F3.2).
const ROLE_NAMES = { OWNER: "Owner role", ADMIN: "Admin role", MEMBER: "Member role" } as const;

export function reasonText(reason: CapabilityReason): string {
  if (reason.kind === "none") return "Not allowed";
  if (reason.kind === "role") return ROLE_NAMES[reason.role];
  if (!reason.teamId) return "Personal grant";
  const through = `Grant through ${reason.teamHandle ? `@${reason.teamHandle}` : "a team"}`;
  return reason.scope === "TEAM_OWN" ? `${through}, own decisions only` : through;
}

// "some": only for decisions a team of theirs owns.
export type Answer = "yes" | "some" | "no";
export function answerOf(row: CapabilityExplainRow): Answer {
  if (row.allowed) return "yes";
  return row.teamOwnOnly.length ? "some" : "no";
}
export const ANSWER_LABELS: Readonly<Record<Answer, string>> = { yes: "Yes", some: "Sometimes", no: "No" };
