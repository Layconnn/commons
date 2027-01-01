"use client";

// "Imported from Notion, 3 Jan" on a page or a task that an import created
// (H7 FR-52). Row 8 replaces this body.
export function ImportedFrom({ workspaceId, target }: { workspaceId: string; target: { pageId: string } | { taskId: string } }) {
  void workspaceId; void target;
  return null;
}
