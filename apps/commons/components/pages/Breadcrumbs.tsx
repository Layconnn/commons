"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";

import type { PageBreadcrumb } from "@repo/validators/page";
import { pageTitleOrUntitled } from "@/lib/pages/labels";

import { pageHref } from "./pageUI";

// A page's location (knowledge FRD, F1): "Pages" (or "Private"), then its
// ancestors as links, and the database for a row. Titles follow live with
// the page meta.
export type BreadcrumbsProps = { workspaceId: string; items: PageBreadcrumb[]; current: string; private?: boolean };

export function Breadcrumbs({ workspaceId, items, current, private: isPrivate = false }: BreadcrumbsProps) {
  const root = { href: `/workspace/${workspaceId}/pages${isPrivate ? "?filter=mine" : ""}`, label: isPrivate ? "Private" : "Pages" };
  return <nav aria-label="Breadcrumb" className="mb-5 min-w-0">
    <ol className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1 text-[0.8125rem] text-text-muted">
      <li className="flex min-w-0 items-center">
        <Link href={root.href} className="truncate rounded-md px-1 py-0.5 hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring">{root.label}</Link>
      </li>
      {items.map((item) => <li key={item.id} className="flex min-w-0 items-center">
        <ChevronRight size={13} aria-hidden="true" className="mr-1 shrink-0 opacity-70" />
        <Link href={pageHref(workspaceId, item.id)} className="flex min-w-0 max-w-[14rem] items-center gap-1 truncate rounded-md px-1 py-0.5 hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring">
          {item.icon ? <span aria-hidden="true">{item.icon}</span> : null}
          <span className="truncate">{pageTitleOrUntitled(item.title)}</span>
        </Link>
      </li>)}
      <li className="flex min-w-0 items-center">
        <ChevronRight size={13} aria-hidden="true" className="mr-1 shrink-0 opacity-70" />
        <span aria-current="page" className="truncate px-1 py-0.5 font-medium text-text-secondary">{current}</span>
      </li>
    </ol>
  </nav>;
}
