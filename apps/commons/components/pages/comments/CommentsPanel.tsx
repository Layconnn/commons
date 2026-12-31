"use client";

import type { PageMeta } from "@repo/validators/page";

// The comments panel (knowledge FRD, FR-34 to FR-37): open and resolved threads in
// document order, docked at 1280 px and wider, a bottom sheet below.
//
// Cross-row stub (row 1): row 6 replaces the body. Until then it renders nothing.
export type CommentsPanelProps = { page: PageMeta; open: boolean; onClose: () => void };

export function CommentsPanel({ page, open, onClose }: CommentsPanelProps) {
  void page;
  void open;
  void onClose;
  return null;
}
