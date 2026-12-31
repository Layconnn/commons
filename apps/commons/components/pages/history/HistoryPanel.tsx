"use client";

import type { PageMeta } from "@repo/validators/page";

// The history panel (knowledge FRD, FR-39 to FR-42): versions, view, compare with
// current and restore.
//
// Cross-row stub (row 1): row 7 replaces the body. Until then it renders nothing.
export type HistoryPanelProps = { page: PageMeta; open: boolean; onClose: () => void };

export function HistoryPanel({ page, open, onClose }: HistoryPanelProps) {
  void page;
  void open;
  void onClose;
  return null;
}
