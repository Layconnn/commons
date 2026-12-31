"use client";

import type { PageMeta } from "@repo/validators/page";

// The header's History button (knowledge FRD, FR-39 to FR-42): opens the history panel.
//
// Cross-row stub (row 1): row 7 replaces the body. Until then it renders nothing.
export type HistoryButtonProps = { page: PageMeta; onOpen: () => void };

export function HistoryButton({ page, onOpen }: HistoryButtonProps) {
  void page;
  void onOpen;
  return null;
}
