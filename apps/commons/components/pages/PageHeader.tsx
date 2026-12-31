"use client";

import type { ReactNode } from "react";

import type { PageMeta } from "@repo/validators/page";
import { timeAgo } from "@/components/activity/RecentActivity";
import { StatusPill } from "@/components/ui/Canopy";
import { ACCESS_LABELS, BADGE_COPY, pageTitleOrUntitled } from "@/lib/pages/labels";

// A page's header (knowledge FRD, F1, FR-4): icon and title, access, owner and
// last edit, the badges and actions other rows add (PageView passes them in),
// and the page menu.
//
// Row 1 ships this read-only header so every page has its title (one h1);
// row 2 replaces the body with the editable title, icon picker, Share, Save
// and the page menu, and keeps the menu's slot list.
export type PageHeaderProps = {
  page: PageMeta;
  // Verification and other badges beside the title (PageView's header badges slot).
  badges?: ReactNode;
  // Buttons on the right (PageView's header actions slot).
  actions?: ReactNode;
};

export function PageHeader({ page, badges, actions }: PageHeaderProps) {
  const title = pageTitleOrUntitled(page.title);
  return <header className="canopy-rise min-w-0">
    <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="min-w-0 flex-[1_1_24rem]">
        {page.icon ? <p aria-hidden="true" className="mb-2 text-[2.5rem] leading-none">{page.icon}</p> : null}
        <h1 className={`type-canopy-title text-[2.35rem] wrap-anywhere sm:text-[2.875rem] ${page.title.trim() ? "" : "text-text-muted"}`}>{title}</h1>
        <div className="mt-3 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[0.8125rem] text-text-muted">
          <StatusPill tone="neutral">{ACCESS_LABELS[page.access]}</StatusPill>
          {page.isTemplate ? <StatusPill tone="neutral">{BADGE_COPY.template}</StatusPill> : null}
          {page.archivedAt ? <StatusPill tone="attention">{BADGE_COPY.inTrash}</StatusPill> : null}
          {badges}
          {page.owner ? <span>Owner <span className="font-medium text-text-secondary">{page.owner.label}</span></span> : page.access !== "PRIVATE" ? <span>{BADGE_COPY.needsOwner}</span> : null}
          {page.lastEditedAt ? <><span aria-hidden="true">·</span><span>Edited {page.lastEditedLabel ? `by ${page.lastEditedLabel} ` : ""}<time dateTime={new Date(page.lastEditedAt).toISOString()}>{timeAgo(page.lastEditedAt)}</time></span></> : null}
        </div>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
    {/* The page menu's items (row 2 builds the menu):
        H4 slots (page menu): knowledge rows replace their own placeholder with one line.
        H4 row 4: <SaveAsTemplateMenuItem page={page} /> (components/pages/templates/SaveTemplateDialog.tsx)
        H4 row 12: <MenuItem href={`/api/pages/${page.id}/export?format=md`}>Export as Markdown</MenuItem>
        /H4 slots */}
  </header>;
}
