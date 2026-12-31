"use client";

import type { PageMeta } from "@repo/validators/page";

// Verify, re-verify and remove verification (knowledge FRD, FR-59, FR-62), for the
// owner and managers.
//
// Cross-row stub (row 1): row 10 replaces the body. Until then it renders nothing.
export type VerifyMenuProps = { page: PageMeta };

export function VerifyMenu({ page }: VerifyMenuProps) {
  void page;
  return null;
}
