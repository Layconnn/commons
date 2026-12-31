"use client";

import type { DraftSource } from "@repo/validators/intelligence";

// "Draft a decision" from a discussion, a message (and its thread), a page,
// or a selection in the page editor (H6 FRD, F5.1, FR-32). variant "menu" is
// a menu item; "button" the selection toolbar's button.
// Row 1 stub with the final props: renders nothing. Row 5 fills it.
export function DraftDecisionAction({ workspaceId, source, variant = "menu", onDone }: {
  workspaceId: string;
  source: DraftSource;
  variant?: "menu" | "button";
  // Menus close themselves when the sheet opens.
  onDone?: () => void;
}) {
  void workspaceId;
  void source;
  void variant;
  void onDone;
  return null;
}
