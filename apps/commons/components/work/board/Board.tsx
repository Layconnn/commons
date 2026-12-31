"use client";

import type { BoardGroup, TaskFilters } from "@repo/validators/task";

// The board view (work FRD, F9, FR-35 to FR-37): columns by status, assignee
// or priority; drag, keyboard pick-up with polite announcements, and Move
// to...; columns scroll inside the board; one column with a switcher on
// phones.
//
// Cross-row stub (row 1): row 5 replaces the body. Until then it renders nothing.
export type BoardProps = { workspaceId: string; filters: TaskFilters; group: BoardGroup; showCanceled?: boolean };

export function Board({ workspaceId, filters, group, showCanceled }: BoardProps) {
  void workspaceId;
  void filters;
  void group;
  void showCanceled;
  return null;
}
