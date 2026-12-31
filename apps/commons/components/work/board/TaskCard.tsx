"use client";

import type { TaskListItem } from "@repo/validators/task";

// A task on a board (work FRD, F9.2): key, title, priority, assignee, due
// date, decision chip and pull request state (row 7's badge slot).
//
// Cross-row stub (row 1): row 5 replaces the body. Until then it renders nothing.
export type TaskCardProps = { workspaceId: string; task: TaskListItem };

export function TaskCard({ workspaceId, task }: TaskCardProps) {
  void workspaceId;
  void task;
  return null;
}
