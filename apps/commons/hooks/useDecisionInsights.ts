"use client";

import type { DecisionFilters } from "@repo/validators/decision";
import { TIMELINE_PAGE_SIZE } from "@repo/validators/decision-insights";

import { trpc } from "@/lib/trpc/api-client";

// Timeline and decision health (signature depth FRD, FR-33 to FR-36). Live
// notices refetch them (lib/live/rules.ts), so no polling.
export function useDecisionTimeline(workspaceId: string, filters: DecisionFilters) {
  return trpc.decisionInsights.timeline.useInfiniteQuery(
    { workspaceId, take: TIMELINE_PAGE_SIZE, ...filters },
    { getNextPageParam: (page) => page.nextCursor ?? undefined, enabled: Boolean(workspaceId) },
  );
}

export function useDecisionHealth(workspaceId: string) {
  return trpc.decisionInsights.health.useQuery({ workspaceId }, { enabled: Boolean(workspaceId) });
}

export function useHealthForHome() {
  return trpc.decisionInsights.healthForHome.useQuery();
}
