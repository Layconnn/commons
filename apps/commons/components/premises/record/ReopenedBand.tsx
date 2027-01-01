"use client";

// What gave way, "Keep it" and "Discuss a replacement", above everything else
// on a reopened decision (Public Premises FR-35). Row A8 replaces this body
// (it renders nothing while no reopening is open).
export function ReopenedBand({ workspaceId, decisionId, version }: {
  workspaceId: string;
  decisionId: string;
  version: number;
}) {
  void workspaceId; void decisionId; void version;
  return null;
}
