"use client";

// The Why panel on a task (work FRD, F3.2, FR-56): the decision it serves and
// where that came from, live; "Choose decision" without one.
//
// Cross-row stub (row 1): row 8 replaces the body. Until then it renders nothing.
export type WhyPanelProps = { workspaceId: string; taskId: string };

export function WhyPanel({ workspaceId, taskId }: WhyPanelProps) {
  void workspaceId;
  void taskId;
  return null;
}
