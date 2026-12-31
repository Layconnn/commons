"use client";

// A decision's Delivery section (work FRD, F6, FR-21, FR-25, FR-60): progress,
// counts per status, the tasks serving it, its projects and linked pull
// requests (row 7's GitHubLinks for the decision inside it), "Add task".
//
// Cross-row stub (row 1): row 4 replaces the body. Until then it renders nothing.
export type DeliveryPanelProps = { workspaceId: string; decisionId: string };

export function DeliveryPanel({ workspaceId, decisionId }: DeliveryPanelProps) {
  void workspaceId;
  void decisionId;
  return null;
}
