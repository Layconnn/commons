"use client";

// A decision's owning team in its Details (H7 FR-12): the chip, and a
// TeamSelect for stewards that saves through decision.updateDetails with the
// expected version. Row 2 replaces this body.
export function DecisionTeamField({ workspaceId, decisionId, version, teamId, editable }: {
  workspaceId: string;
  decisionId: string;
  version: number;
  teamId: string | null;
  editable: boolean;
}) {
  void workspaceId; void decisionId; void version; void teamId; void editable;
  return null;
}
