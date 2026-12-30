"use client";

import { useCallback, useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { DecisionFilters } from "@repo/validators/decision";
import type { SavedViewPage } from "@repo/validators/saved-view";

import { FILTER_KEYS, parseFilters, serializeFilters } from "@/lib/decision-filters";

// The filters of a decisions page, kept in the address (FR-34): they combine,
// survive a reload and can be shared. Changing one replaces the address
// without scrolling or adding a history entry per choice.
export function useDecisionFilters(page: SavedViewPage) {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const query = params.toString();
  const { filters, dropped } = useMemo(() => parseFilters(query, page), [query, page]);
  // Only filter keys count as dropped: other address keys belong to someone else.
  const stale = dropped.filter((key) => (FILTER_KEYS as readonly string[]).includes(key));

  const apply = useCallback((next: DecisionFilters) => {
    const serialized = serializeFilters(next, page);
    router.replace(serialized ? `${pathname}?${serialized}` : pathname, { scroll: false });
  }, [page, pathname, router]);

  const setFilter = useCallback(<K extends keyof DecisionFilters>(key: K, value: DecisionFilters[K] | undefined) => {
    apply({ ...filters, [key]: value });
  }, [apply, filters]);

  return { filters, stale, setFilter, clear: () => apply({}) };
}
