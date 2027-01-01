"use client";

import Link from "next/link";
import { ArrowRight, History } from "lucide-react";

import { SectionLabel } from "@/components/ui/Canopy";
import { trpc } from "@/lib/trpc/api-client";

import { changesSinceLabel } from "./labels";

// Home's Catch me up cards (H6 FRD, F3.1, FR-24): one per workspace with
// changes since the member's last visit ("23 changes since Tuesday 16:40"),
// without AI. Refreshed live by catchUp.homeCards (every change Catch me up
// lists, and catchup.changed when the member catches up elsewhere). Nothing
// shows while loading, on error or without changes: Home stays calm.
export function CatchUpCards() {
  const cards = trpc.catchUp.homeCards.useQuery(undefined, { staleTime: 30_000 });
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
