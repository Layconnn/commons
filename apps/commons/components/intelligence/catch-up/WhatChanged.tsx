"use client";

import Link from "next/link";
import { FileText, Hash, ListTodo, MessageCircle, MessagesSquare, Scale, type LucideIcon } from "lucide-react";

import type { CatchUpChanges, ChangeItem, ChangeSectionKey } from "@repo/validators/intelligence";

import { timeAgo } from "@/components/activity/RecentActivity";
import { ErrorState } from "@/components/common/StateNotice";
import { SectionLabel } from "@/components/ui/Canopy";

import { CAPPED_NOTICE, nothingChanged } from "./labels";

// What changed (H6 FRD, F3.5, FR-19): the deterministic list behind the
// brief, grouped by section, each change linked. Needs no AI. Refreshed live
// by catchUp.changes on every change it lists.

const SECTION_ICONS: Record<ChangeSectionKey, LucideIcon> = {
  decisions: Scale,
  discussions: MessagesSquare,
  channels: Hash,
  direct: MessageCircle,
  pages: FileText,
  tasks: ListTodo,
};

function ChangeRow({ item, now }: { item: ChangeItem; now: number }) {
  return <li className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-3 sm:flex-nowrap">
    <span className="min-w-0 flex-1 basis-56">
      <Link href={item.href} className="wrap-anywhere text-[0.9375rem] font-medium text-text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">{item.title}</Link>
      <span className="mt-0.5 block text-[0.8125rem] text-text-muted">
        {[item.detail, item.actor ? `by ${item.actor}` : null].filter(Boolean).join(" · ")}
      </span>
    </span>
    {item.mentions ? <span className="shrink-0 rounded-full bg-attention-soft px-2 py-0.5 text-xs font-medium text-attention-text">{item.mentions} @you</span> : null}
    <time dateTime={item.at} className="shrink-0 text-xs text-text-muted" suppressHydrationWarning>{timeAgo(item.at, now)}</time>
  </li>;
}

export function WhatChanged({ changes, loading, error, onRetry, retrying = false, now }: {
  changes: CatchUpChanges | undefined;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  retrying?: boolean;
  // When the data was fetched: relative times are counted from it.
  now: number;
}) {
  const shown = changes?.sections.reduce((sum, section) => sum + section.items.length, 0) ?? 0;
  return <section aria-labelledby="what-changed-heading" className="min-w-0 pt-8">
    <SectionLabel id="what-changed-heading" className="mb-3.5">What changed{changes ? ` · ${changes.total}` : ""}</SectionLabel>
    {changes?.capped ? <p className="mb-3.5 rounded-xl border border-border-subtle bg-surface-subtle px-4 py-3 text-[0.8125rem] text-text-secondary">{CAPPED_NOTICE}</p> : null}
    {loading ? <div role="status" aria-label="Loading what changed" className="space-y-3">
      {[1, 2, 3].map((row) => <span key={row} aria-hidden="true" className="block h-16 rounded-2xl bg-surface-active motion-safe:animate-pulse" />)}
    </div> : null}
    {error ? <ErrorState title="Could not load what changed" description="Please try again in a moment." onRetry={onRetry} retrying={retrying} /> : null}
    {changes && !changes.total ? <div className="rounded-2xl border border-dashed border-border px-5 py-6">
      <p className="font-serif text-[1.375rem] text-text-primary" suppressHydrationWarning>{nothingChanged(changes.from, now)}</p>
    </div> : null}
    {changes?.sections.length ? <div className="flex flex-col gap-5">
      {changes.sections.map((section) => {
        const Icon = SECTION_ICONS[section.key];
        const count = section.items.length;
        return <section key={section.key} aria-labelledby={`changes-${section.key}`} className="min-w-0">
          <h3 id={`changes-${section.key}`} className="mb-2 flex items-center gap-2 text-[0.8125rem] font-semibold text-text-primary">
            <Icon aria-hidden="true" size={15} strokeWidth={1.8} className="text-text-muted" />
            {section.title}
            <span className="font-normal text-text-muted">{count}</span>
          </h3>
          <ul aria-label={section.title} className="divide-y divide-border-subtle overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-card">
            {section.items.map((item) => <ChangeRow key={item.key} item={item} now={now} />)}
          </ul>
        </section>;
      })}
    </div> : null}
    {changes && changes.total > shown ? <p className="mt-3 text-[0.8125rem] text-text-muted">Showing the {shown} most recent of {changes.total} changes.</p> : null}
  </section>;
}
