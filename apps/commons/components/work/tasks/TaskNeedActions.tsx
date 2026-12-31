"use client";

// "Needs you" actions on a task due today or overdue (work FRD, FR-11):
// **Done** closes it; **Open** is the card's own link.
//
// Cross-row stub (row 1): row 2 replaces the body. Until then it renders nothing.
export type TaskNeedActionsProps = { workspaceId: string; taskId: string; title: string };

export function TaskNeedActions({ workspaceId, taskId, title }: TaskNeedActionsProps) {
  void workspaceId;
  void taskId;
  void title;
  return null;
}
