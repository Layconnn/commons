"use client";

import type { DecisionGraphInput } from "@repo/validators/decision-insights";
import { trpc } from "@/lib/trpc/api-client";

// Links between decisions and the graph (signature depth FR-29 to FR-32).
// Live notices refresh these in other tabs (lib/live/rules.ts,
// "decision.linked"); here a change refreshes this tab at once.

export function useDecisionLinks(workspaceId: string, decisionId: string, enabled = true) {
  return trpc.decisionLink.list.useQuery({ workspaceId, decisionId }, { enabled: enabled && Boolean(workspaceId && decisionId) });
}

export function useLinkCandidates(workspaceId: string, decisionId: string, query: string, enabled: boolean) {
  return trpc.decisionLink.candidates.useQuery(
    { workspaceId, decisionId, query: query.trim() || undefined, take: 20 },
    { enabled: enabled && Boolean(workspaceId && decisionId), placeholderData: (previous) => previous },
  );
}

export function useDecisionGraph(input: DecisionGraphInput) {
  return trpc.decisionInsights.graph.useQuery(input, { enabled: Boolean(input.workspaceId), placeholderData: (previous) => previous });
}

export function useLinkActions(workspaceId: string) {
  const utils = trpc.useUtils();
  const refresh = () => Promise.all([
    // A link shows on both decisions.
    utils.decisionLink.list.invalidate({ workspaceId }),
    utils.decisionLink.candidates.invalidate({ workspaceId }),
    utils.decisionInsights.graph.invalidate({ workspaceId }),
  ]);
  return {
    add: trpc.decisionLink.add.useMutation({ onSuccess: refresh }),
    remove: trpc.decisionLink.remove.useMutation({ onSuccess: refresh, onError: refresh }),
  };
}
