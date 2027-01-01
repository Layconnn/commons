"use client";

// The owning team as a small chip linking to its page (H7 FR-12). Row 2
// replaces this body (it renders nothing without a team).
export function TeamChip({ workspaceId, teamId, className }: {
  workspaceId: string;
  teamId: string | null | undefined;
  className?: string;
}) {
  void workspaceId; void teamId; void className;
  return null;
}
