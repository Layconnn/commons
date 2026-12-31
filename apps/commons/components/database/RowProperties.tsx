"use client";

import type { PageMeta } from "@repo/validators/page";

// A database row opened as a page (knowledge FRD, FR-46): its properties above the editor.
//
// Cross-row stub (row 1): row 8 replaces the body. Until then it renders nothing.
export type RowPropertiesProps = { page: PageMeta };

export function RowProperties({ page }: RowPropertiesProps) {
  void page;
  return null;
}
