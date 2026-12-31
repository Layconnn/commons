"use client";

import type { PageMeta } from "@repo/validators/page";

// The block editor (knowledge FRD, FR-13 to FR-22): Tiptap with Collaboration on
// the page's Yjs document (lib/pages/sync/provider.ts), read-only for readers.
//
// Cross-row stub (row 1): row 3 replaces the body. Until then it renders nothing.
export type PageEditorProps = { page: PageMeta };

export function PageEditor({ page }: PageEditorProps) {
  void page;
  return null;
}
