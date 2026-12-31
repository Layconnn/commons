"use client";

import type { PageMeta } from "@repo/validators/page";

// The verification badge (knowledge FRD, FR-59 to FR-61): "Verified by Ada · until
// 3 Apr 2027", "Needs review", "Edited since verified by N people".
//
// Cross-row stub (row 1): row 10 replaces the body. Until then it renders nothing.
export type VerifiedBadgeProps = { page: PageMeta };

export function VerifiedBadge({ page }: VerifiedBadgeProps) {
  void page;
  return null;
}
