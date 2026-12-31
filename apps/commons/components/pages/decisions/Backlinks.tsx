"use client";

import type { PageMeta } from "@repo/validators/page";

// "Linked from" (knowledge FRD, FR-27): readable pages whose content links to or
// embeds this one, with the linking block's text.
//
// Cross-row stub (row 1): row 5 replaces the body. Until then it renders nothing.
export type BacklinksProps = { page: PageMeta };

export function Backlinks({ page }: BacklinksProps) {
  void page;
  return null;
}
