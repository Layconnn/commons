"use client";

// A task's activity (work FRD, F3.4, F4, FR-15, FR-16): comments and history
// in time order, "Comments only", and the comment box at the bottom.
//
// Cross-row stub (row 1): row 3 replaces the body. Until then it renders nothing.
export type TaskActivityProps = { workspaceId: string; taskId: string };

export function TaskActivity({ workspaceId, taskId }: TaskActivityProps) {
  void workspaceId;
  void taskId;
  return null;
}
