"use client";

import type { PageBreadcrumb } from "@repo/validators/page";

// A page's location (knowledge FRD, F1): its ancestors as links, "Private"
// for private pages, and the database for a row.
//
// Cross-row stub (row 1): row 2 replaces the body. Until then it renders nothing.
export type BreadcrumbsProps = { workspaceId: string; items: PageBreadcrumb[]; current: string };

export function Breadcrumbs({ workspaceId, items, current }: BreadcrumbsProps) {
  void workspaceId;
  void items;
  void current;
  return null;
}
