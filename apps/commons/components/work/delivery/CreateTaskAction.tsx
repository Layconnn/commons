"use client";

// "Create task" in a message's or comment's menu (work FRD, F7.3, FR-28): opens
// the task form with the text as title and the message or comment as the
// source.
//
// Cross-row stub (row 1): row 4 replaces the body. Until then it renders nothing.
export type CreateTaskActionProps = { workspaceId: string; source: { kind: "MESSAGE" | "COMMENT"; id: string }; text: string; variant?: "menu" | "button" };

export function CreateTaskAction({ workspaceId, source, text, variant }: CreateTaskActionProps) {
  void workspaceId;
  void source;
  void text;
  void variant;
  return null;
}
