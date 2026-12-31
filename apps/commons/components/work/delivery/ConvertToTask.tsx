"use client";

// "Convert to task" on an H4 action item (work FRD, F7.1, FR-26), or "Convert
// all" for a page; a converted item shows its key chip instead.
//
// Cross-row stub (row 1): row 4 replaces the body. Until then it renders nothing.
export type ConvertToTaskProps = { workspaceId: string; pageId: string; blockId?: string; taskId?: string | null; all?: boolean };

export function ConvertToTask({ workspaceId, pageId, blockId, taskId, all }: ConvertToTaskProps) {
  void workspaceId;
  void pageId;
  void blockId;
  void taskId;
  void all;
  return null;
}
