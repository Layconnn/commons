"use client";

import type { ReactNode } from "react";

// "New page" (knowledge FRD, FR-1, F1): a blank page at the top level, as a
// child, or under Private, and the other ways to start one (slots below).
//
// Cross-row stub (row 1): row 2 replaces the body and keeps the slot list.
// Until then it renders nothing.
export type NewPageMenuProps = {
  workspaceId: string;
  parentId?: string | null;
  private?: boolean;
  // The button that opens the menu; a default "New page" button otherwise.
  trigger?: ReactNode;
  onCreated?: (pageId: string) => void;
};

export function NewPageMenu({ workspaceId, parentId, private: isPrivate, trigger, onCreated }: NewPageMenuProps) {
  void workspaceId;
  void parentId;
  void isPrivate;
  void trigger;
  void onCreated;
  return null;
  // The menu's items, after "Blank page":
  // H4 slots (new page menu): knowledge rows replace their own placeholder with one line.
  // H4 row 4: <FromTemplateMenuItem workspaceId={workspaceId} parentId={parentId} private={isPrivate} /> (components/pages/templates/SaveTemplateDialog.tsx)
  // H4 row 8: <MenuItem onSelect={createDatabase}>Database</MenuItem>
  // /H4 slots
}
