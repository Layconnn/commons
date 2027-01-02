"use client";

import Link from "next/link";

import type { CatchUpChanges, ChangeItem } from "@repo/validators/intelligence";

import { sectionTitle } from "@/components/home/styles";
import { timeAgo } from "@/components/activity/RecentActivity";
import { ErrorState } from "@/components/common/StateNotice";

import { CAPPED_NOTICE, nothingChanged } from "./labels";

// What changed (H6 FRD, F3.5, FR-19): the deterministic list behind the
// brief, grouped by section, each change linked. Needs no AI. Refreshed live
// by catchUp.changes on every change it lists.

function ChangeRow({ item, now }: { item: ChangeItem; now: number }) {
  return <li className="flex min-w-0 flex-wrap items-baseline gap-x-5 gap-y-1 py-3.5 sm:flex-nowrap">
    <span className="min-w-0 flex-1 basis-56">
      <Link href={item.href} className="wrap-anywhere font-semibold text-text-primary underline-offset-4 hover:underline">{item.title}</Link>
      <span className="mt-0.5 block text-sm text-text-secondary">
        {[item.detail, item.actor ? `by ${item.actor}` : null].filter(Boolean).join(" · ")}
      </span>
    </span>
    {item.mentions ? <span className="shrink-0 rounded-sm bg-attention-soft px-2 py-0.5 text-xs font-semibold text-attention-text">{item.mentions} @you</span> : null}
    <time dateTime={item.at} className="shrink-0 text-sm text-text-secondary" suppressHydrationWarning>{timeAgo(item.at, now)}</time>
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
  return <section aria-labelledby="what-changed-heading" className="min-w-0">
    <h2 id="what-changed-heading" className={`${sectionTitle} mb-4`}>What changed{changes ? ` · ${changes.total}` : ""}</h2>
    {changes?.capped ? <p className="mb-4 max-w-[66ch] text-text-secondary">{CAPPED_NOTICE}</p> : null}
    {loading ? <div role="status" aria-label="Loading what changed" className="space-y-3">
      {[1, 2, 3].map((row) => <span key={row} aria-hidden="true" className="block h-16 rounded-sm bg-surface-active motion-safe:animate-pulse" />)}
    </div> : null}
    {error ? <ErrorState title="Could not load what changed" description="Please try again in a moment." onRetry={onRetry} retrying={retrying} /> : null}
    {changes && !changes.total ? <div className="border-y border-border py-6">
      <p className="type-card-title m-0" suppressHydrationWarning>{nothingChanged(changes.from, now)}</p>
    </div> : null}
    {changes?.sections.length ? <div className="flex flex-col gap-9">
      {changes.sections.map((section) => {
        const count = section.items.length;
        return <section key={section.key} aria-labelledby={`changes-${section.key}`} className="min-w-0">
          <h3 id={`changes-${section.key}`} className="type-card-title m-0 mb-2.5 flex items-baseline gap-2.5">
            {section.title}
            <span className="font-sans text-sm font-normal tracking-normal text-text-secondary">{count}</span>
          </h3>
          <ul aria-label={section.title} className="m-0 list-none divide-y divide-border border-y border-border p-0">
            {section.items.map((item) => <ChangeRow key={item.key} item={item} now={now} />)}
          </ul>
        </section>;
      })}
    </div> : null}
    {changes && changes.total > shown ? <p className="mt-4 text-sm text-text-secondary">Showing the {shown} most recent of {changes.total} changes.</p> : null}
  </section>;
}
