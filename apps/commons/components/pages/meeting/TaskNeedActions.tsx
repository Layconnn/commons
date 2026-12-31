"use client";

// "Needs you" actions on an action item (knowledge FRD, FR-69): Done ticks the
// to-do in the page for every open copy.
//
// Cross-row stub (row 1): row 11 replaces the body. Until then it renders nothing.
export type TaskNeedActionsProps = { taskId: string; title: string };

export function TaskNeedActions({ taskId, title }: TaskNeedActionsProps) {
  void taskId;
  void title;
  return null;
}
