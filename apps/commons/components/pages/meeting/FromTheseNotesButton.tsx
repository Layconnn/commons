"use client";

import type { PageMeta } from "@repo/validators/page";

// The header's "From these notes" button (knowledge FRD, FR-66): opens the meeting panel.
//
// Cross-row stub (row 1): row 11 replaces the body. Until then it renders nothing.
export type FromTheseNotesButtonProps = { page: PageMeta; onOpen: () => void };

export function FromTheseNotesButton({ page, onOpen }: FromTheseNotesButtonProps) {
  void page;
  void onOpen;
  return null;
}
