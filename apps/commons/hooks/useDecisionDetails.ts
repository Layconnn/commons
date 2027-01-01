"use client";

import { trpc } from "@/lib/trpc/api-client";

// A decision's details (signature depth FRD, F7): owner, team, badges,
// assumptions and dates. Each change is a revision, so the record, its history and the
// list refresh here; other tabs refresh from the live notice.
export function useDecisionDetailsActions(workspaceId: string, decisionId: string) {
  const utils = trpc.useUtils();
  const refresh = async () => {
    await Promise.all([
      utils.decision.getById.invalidate({ workspaceId, decisionId }),
      utils.decision.revisions.invalidate({ workspaceId, decisionId }),
      utils.decision.listByWorkspace.invalidate({ workspaceId }),
    ]);
  };
  const onError = async (error: { data?: { code?: string } | null }) => {
    // A stale version or lost access: show the latest record.
    if (["CONFLICT", "FORBIDDEN", "UNAUTHORIZED", "NOT_FOUND"].includes(error.data?.code ?? "")) {
      await utils.decision.getById.invalidate({ workspaceId, decisionId });
    }
  };
  const setOwner = trpc.decisionDetails.setOwner.useMutation({ onSuccess: refresh, onError });
  const setTeam = trpc.decisionDetails.setTeam.useMutation({ onSuccess: refresh, onError });
  const setBadges = trpc.decisionDetails.setBadges.useMutation({ onSuccess: refresh, onError });
  const setDates = trpc.decisionDetails.setDates.useMutation({ onSuccess: refresh, onError });
  const setAssumptions = trpc.decisionDetails.setAssumptions.useMutation({ onSuccess: refresh, onError });
  return { setOwner, setTeam, setBadges, setDates, setAssumptions };
}
