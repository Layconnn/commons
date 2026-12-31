"use client";

// A decision record's "Follow-ups" (knowledge FRD, FR-68): action items linked to
// it, with owner, due date and done state, live.
//
// Cross-row stub (row 1): row 11 replaces the body. Until then it renders nothing.
export type DecisionFollowUpsProps = { workspaceId: string; decisionId: string };

export function DecisionFollowUps({ workspaceId, decisionId }: DecisionFollowUpsProps) {
  void workspaceId;
  void decisionId;
  return null;
}
