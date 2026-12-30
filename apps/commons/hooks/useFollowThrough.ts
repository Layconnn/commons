"use client";

import { trpc } from "@/lib/trpc/api-client";

// Revisits and outcome reviews on a decision (signature depth FRD, F8, F9).
export function useFollowThroughHistory(workspaceId: string, decisionId: string, enabled = true) {
  return trpc.followThrough.history.useQuery({ workspaceId, decisionId }, { enabled: enabled && Boolean(workspaceId && decisionId) });
}

// Recording returns the fresh decision, which replaces the cached record;
// the history, revisions, Inbox and Needs you refetch. Other tabs and members
// follow through the live notice for the activity event.
export function useFollowThroughActions(workspaceId: string, decisionId: string) {
  const utils = trpc.useUtils();
  const onSuccess = (data: Awaited<ReturnType<typeof utils.decision.getById.fetch>>) => {
    utils.decision.getById.setData({ workspaceId, decisionId }, data);
    void utils.followThrough.history.invalidate({ workspaceId, decisionId });
    void utils.decision.revisions.invalidate({ workspaceId, decisionId });
    void utils.home.needsYou.invalidate();
    void utils.notification.listForUser.invalidate();
  };
  const onError = () => void utils.decision.getById.invalidate({ workspaceId, decisionId });
  return {
    recordRevisit: trpc.followThrough.recordRevisit.useMutation({ onSuccess, onError }),
    recordOutcome: trpc.followThrough.recordOutcome.useMutation({ onSuccess, onError }),
  };
}
