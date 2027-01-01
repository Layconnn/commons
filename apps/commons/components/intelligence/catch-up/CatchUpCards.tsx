"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { ArrowRight, History } from "lucide-react";

import { useLiveNotices } from "@/components/live/LiveProvider";
import { SectionLabel } from "@/components/ui/Canopy";
import { catchUpCounts } from "@/lib/live/rules";
import { trpc } from "@/lib/trpc/api-client";

import { changesSinceLabel } from "./labels";

// Home's Catch me up cards (H6 FRD, F3.1, FR-24): one per workspace with
// changes since the member's last visit ("23 changes since Tuesday 16:40"),
// without AI. catchup.changed (caught up elsewhere) refreshes them at once.
// Every other change Catch me up counts refreshes them at most once every
// REFRESH_MS, always ending with the latest counts: each refresh counts
// changes in up to 12 workspaces, and a busy workspace changes many times a
// minute. Nothing shows while loading, on error or without changes: Home
// stays calm.
export const REFRESH_MS = 30_000;

export function CatchUpCards() {
  const cards = trpc.catchUp.homeCards.useQuery(undefined, { staleTime: REFRESH_MS });
  useThrottledCardRefresh();
  const items = cards.data ?? [];
  if (!items.length) return null;
  return <section aria-labelledby="catch-up-cards-heading" className="min-w-0 pt-6">
    <SectionLabel id="catch-up-cards-heading" className="mb-3.5">Catch me up</SectionLabel>
    <ul aria-label="Catch me up" className="grid gap-3 sm:grid-cols-2 min-[1400px]:grid-cols-3">
      {items.map((card) => <li key={card.workspaceId} className="min-w-0">
        <Link
          href={`/workspace/${card.workspaceId}/catch-up`}
          className="canopy-lift group flex min-h-[4.5rem] min-w-0 items-center gap-3.5 rounded-2xl border border-border-subtle bg-surface px-4 py-3.5 shadow-card transition-colors duration-150 ease-out hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-surface-active text-brand-primary"><History size={17} strokeWidth={1.8} /></span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[0.9375rem] font-medium text-text-primary">{card.workspaceName}</span>
            <span className="mt-0.5 block text-[0.8125rem] text-text-muted" suppressHydrationWarning>{changesSinceLabel(card.count, card.since, cards.dataUpdatedAt)}</span>
          </span>
          <ArrowRight aria-hidden="true" size={16} className="shrink-0 text-text-muted transition-transform duration-150 ease-out group-hover:translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0" />
        </Link>
      </li>)}
    </ul>
  </section>;
}

// Leading and trailing: the first change refreshes now, later ones within
// REFRESH_MS wait for one refresh at the end of the interval.
function useThrottledCardRefresh() {
  const utils = trpc.useUtils();
  const state = useRef<{ last: number; timer?: ReturnType<typeof setTimeout> }>({ last: 0 });
  useEffect(() => () => clearTimeout(state.current.timer), []);
  useLiveNotices((notice) => {
    if (!catchUpCounts(notice) || state.current.timer) return;
    const refresh = () => {
      state.current = { last: Date.now() };
      void utils.catchUp.homeCards.invalidate();
    };
    const wait = state.current.last + REFRESH_MS - Date.now();
    if (wait <= 0) refresh();
    else state.current.timer = setTimeout(refresh, wait);
  });
}
