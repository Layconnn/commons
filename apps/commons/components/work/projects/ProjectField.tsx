"use client";

// A task's project in the rail and form (work FRD, FR-3).
//
// Cross-row stub (row 1): row 5 replaces the body. Until then it renders nothing.
export type ProjectFieldProps = { workspaceId: string; taskId: string; projectId: string | null };

export function ProjectField({ workspaceId, taskId, projectId }: ProjectFieldProps) {
  void workspaceId;
  void taskId;
  void projectId;
  return null;
}
