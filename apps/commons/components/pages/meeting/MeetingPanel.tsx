"use client";

import type { PageMeta } from "@repo/validators/page";

// "From these notes" (knowledge FRD, FR-65 to FR-68): decision lines to propose,
// action items with owners and due dates, and follow-ups for decisions.
//
// Cross-row stub (row 1): row 11 replaces the body. Until then it renders nothing.
export type MeetingPanelProps = { page: PageMeta; open: boolean; onClose: () => void };

export function MeetingPanel({ page, open, onClose }: MeetingPanelProps) {
  void page;
  void open;
  void onClose;
  return null;
}
