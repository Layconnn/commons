"use client";

// A task's owning team in its rail (H7 FR-12), saved through task.update.
// Row 2 replaces this body.
export function TaskTeamField({ workspaceId, taskId, teamId }: {
  workspaceId: string;
  taskId: string;
  teamId: string | null;
}) {
  void workspaceId; void taskId; void teamId;
  return null;
}
