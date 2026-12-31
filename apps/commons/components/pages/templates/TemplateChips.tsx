"use client";

import type { PageMeta } from "@repo/validators/page";

// Up to three template chips and "More templates…" under the title of an empty
// page (knowledge FRD, FR-26); they leave once the page has content.
//
// Cross-row stub (row 1): row 4 replaces the body. Until then it renders nothing.
export type TemplateChipsProps = { page: PageMeta };

export function TemplateChips({ page }: TemplateChipsProps) {
  void page;
  return null;
}
