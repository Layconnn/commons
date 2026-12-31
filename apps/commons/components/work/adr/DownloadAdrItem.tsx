"use client";

// Download as ADR in a decision's menu (work FRD, F16.1, FR-72):
// "0007-<slug>.md".
//
// Cross-row stub (row 1): row 10 replaces the body. Until then it renders nothing.
export type DownloadAdrItemProps = { workspaceId: string; decisionId: string; number: number | null; variant?: "menu" | "button" };

export function DownloadAdrItem({ workspaceId, decisionId, number, variant }: DownloadAdrItemProps) {
  void workspaceId;
  void decisionId;
  void number;
  void variant;
  return null;
}
