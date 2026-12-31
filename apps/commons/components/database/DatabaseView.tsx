"use client";

import type { PageMeta } from "@repo/validators/page";

// A database page's body (knowledge FRD, FR-44 to FR-51): view tabs, filters and
// sorts, and the table (ARIA grid) or board, at full width.
//
// Cross-row stub (row 1): row 8 replaces the body. Until then it renders nothing.
export type DatabaseViewProps = { page: PageMeta };

export function DatabaseView({ page }: DatabaseViewProps) {
  void page;
  return null;
}
