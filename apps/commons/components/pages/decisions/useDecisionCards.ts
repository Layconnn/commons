"use client";

import { keepPreviousData } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";

import type { DecisionCard } from "@repo/validators/page";
import { trpc } from "@/lib/trpc/api-client";

// The live cards behind a page's decision embeds and chips (knowledge FRD,
// FR-28, FR-29). Every embed and chip in an open page registers its decision
// here, and the page asks pageLink.embeds once for all of them (in batches of
// 100), instead of one request per card. Live: decision changes and
// page.content refetch pageLink.embeds (lib/live/rules.ts), so every card on
// the page follows the record within seconds.

export const EMBED_BATCH = 100;
const EMPTY: readonly string[] = [];

type Registry = { counts: Map<string, number>; ids: readonly string[]; listeners: Set<() => void> };
const registries = new Map<string, Registry>();

function registry(pageId: string): Registry {
  let found = registries.get(pageId);
  if (!found) {
    found = { counts: new Map(), ids: EMPTY, listeners: new Set() };
    registries.set(pageId, found);
  }
  return found;
}

function changed(entry: Registry) {
  entry.ids = [...entry.counts.keys()].sort();
  for (const listener of entry.listeners) listener();
}

// Adds a card's decision to the page's set; the returned function removes it.
export function registerDecision(pageId: string, decisionId: string): () => void {
  const entry = registry(pageId);
  const count = entry.counts.get(decisionId) ?? 0;
  entry.counts.set(decisionId, count + 1);
  if (!count) changed(entry);
  return () => {
    const left = (entry.counts.get(decisionId) ?? 1) - 1;
    if (left > 0) {
      entry.counts.set(decisionId, left);
      return;
    }
    entry.counts.delete(decisionId);
    changed(entry);
    if (!entry.counts.size && !entry.listeners.size) registries.delete(pageId);
  };
}

export function registeredDecisions(pageId: string): readonly string[] {
  return registries.get(pageId)?.ids ?? EMPTY;
}

function subscribe(pageId: string, listener: () => void) {
  const entry = registry(pageId);
  entry.listeners.add(listener);
  return () => {
    entry.listeners.delete(listener);
    if (!entry.counts.size && !entry.listeners.size) registries.delete(pageId);
  };
}

// The batch of ids this decision is asked in.
export function batchFor(ids: readonly string[], decisionId: string): string[] {
  const index = ids.indexOf(decisionId);
  if (index < 0) return [];
  const start = Math.floor(index / EMBED_BATCH) * EMBED_BATCH;
  return ids.slice(start, start + EMBED_BATCH);
}

export type DecisionCardState = {
  card: DecisionCard | null;
  loading: boolean;
  // The page or the decision could not be read (or the service is down).
  failed: boolean;
  retry: () => void;
};

export function useDecisionCard(pageId: string, decisionId: string | null): DecisionCardState {
  const ids = useSyncExternalStore(
    (listener) => subscribe(pageId, listener),
    () => registeredDecisions(pageId),
    () => EMPTY,
  );
  useEffect(() => (decisionId ? registerDecision(pageId, decisionId) : undefined), [pageId, decisionId]);
  const batch = decisionId ? batchFor(ids, decisionId) : [];
  const query = trpc.pageLink.embeds.useQuery(
    { pageId, decisionIds: batch },
    { enabled: batch.length > 0, retry: false, staleTime: 15_000, placeholderData: keepPreviousData },
  );
  const card = decisionId ? query.data?.find((item) => item.id === decisionId) ?? null : null;
  return {
    card,
    loading: Boolean(decisionId) && !card && !query.error,
    failed: Boolean(query.error) && !card,
    retry: () => void query.refetch(),
  };
}
