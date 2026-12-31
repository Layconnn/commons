"use client";

// A decision record's "Pages" (knowledge FRD, FR-32): its source page (or "From a
// private page") and the readable pages that embed or link to it.
//
// Cross-row stub (row 1): row 5 replaces the body. Until then it renders nothing.
export type DecisionPagesPanelProps = { workspaceId: string; decisionId: string };

export function DecisionPagesPanel({ workspaceId, decisionId }: DecisionPagesPanelProps) {
  void workspaceId;
  void decisionId;
  return null;
}
