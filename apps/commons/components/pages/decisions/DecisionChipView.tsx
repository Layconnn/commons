"use client";

// The inline decision chip's node view (knowledge FRD, FR-29): status and question, live.
//
// Cross-row stub (row 1): row 5 replaces the body. Until then it renders nothing.
export type DecisionChipViewProps = { workspaceId: string; decisionId: string | null };

export function DecisionChipView({ workspaceId, decisionId }: DecisionChipViewProps) {
  void workspaceId;
  void decisionId;
  return null;
}
