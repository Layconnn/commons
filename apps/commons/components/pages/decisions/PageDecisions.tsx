"use client";

import type { PageMeta } from "@repo/validators/page";

// "Decisions from this page" (knowledge FRD, FR-31): decisions sourced from and
// embedded in the page, each once, with status and owner, live.
//
// Cross-row stub (row 1): row 5 replaces the body. Until then it renders nothing.
export type PageDecisionsProps = { page: PageMeta };

export function PageDecisions({ page }: PageDecisionsProps) {
  void page;
  return null;
}
