"use client";

import { trpc } from "@/lib/trpc/api-client";

// Dissent notes on a finalized decision (signature depth FRD, FR-11, FR-12).
export function useDissent(workspaceId: string, decisionId: string, enabled = true) {
  return trpc.dissent.list.useQuery({ workspaceId, decisionId }, { enabled: enabled && Boolean(workspaceId && decisionId) });
}

export function useDissentHistory(workspaceId: string, decisionId: string, dissentId: string, enabled: boolean) {
  return trpc.dissent.history.useQuery({ workspaceId, decisionId, dissentId }, { enabled: enabled && Boolean(workspaceId && decisionId && dissentId) });
}

// Every dissent mutation returns the fresh list, which replaces the cached
// one; an edit adds an earlier version to the note's history.
export function useDissentActions(workspaceId: string, decisionId: string) {
  const utils = trpc.useUtils();
  const onSuccess = (data: Awaited<ReturnType<typeof utils.dissent.list.fetch>>) => {
    utils.dissent.list.setData({ workspaceId, decisionId }, data);
    void utils.dissent.history.invalidate({ workspaceId, decisionId });
  };
  const onError = () => void utils.dissent.list.invalidate({ workspaceId, decisionId });
  return {
    record: trpc.dissent.record.useMutation({ onSuccess, onError }),
    edit: trpc.dissent.edit.useMutation({ onSuccess, onError }),
    withdraw: trpc.dissent.withdraw.useMutation({ onSuccess, onError }),
  };
}
