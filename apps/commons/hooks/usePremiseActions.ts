"use client";

import { trpc } from "@/lib/trpc/api-client";

// Linking a reason and answering a notice on a saved decision (Public Premises
// FR-29, FR-60, FR-68). The record refreshes here; other tabs refresh from the
// live notice.
export function usePremiseActions(workspaceId: string, decisionId: string) {
  const utils = trpc.useUtils();
  const refresh = async () => {
    await Promise.all([
      utils.decision.getById.invalidate({ workspaceId, decisionId }),
      utils.decision.revisions.invalidate({ workspaceId, decisionId }),
      utils.decision.listByWorkspace.invalidate({ workspaceId }),
    ]);
  };
  // A stale version, a changed notice or lost access: show the record as it is now.
  const onError = async (error: { data?: { code?: string } | null }) => {
    if (["CONFLICT", "FORBIDDEN", "UNAUTHORIZED", "NOT_FOUND"].includes(error.data?.code ?? "")) {
      await utils.decision.getById.invalidate({ workspaceId, decisionId });
    }
  };
  return {
    link: trpc.decision.linkPremise.useMutation({ onSuccess: refresh, onError }),
    unlink: trpc.decision.unlinkPremise.useMutation({ onSuccess: refresh, onError }),
    answer: trpc.decision.answerNotice.useMutation({ onSuccess: refresh, onError }),
  };
}

// The same check on the saved text, for the Finalize dialog (FR-69). Asked
// again each time the dialog opens.
export function usePremiseRecheck(workspaceId: string, decisionId: string) {
  return trpc.decision.recheck.useQuery({ workspaceId, decisionId }, { staleTime: 0, refetchOnMount: "always", retry: false });
}

export function usePremiseSearch(query: string) {
  return trpc.premise.search.useQuery({ ...(query ? { query } : {}), take: 20 }, { staleTime: 30_000, placeholderData: (previous) => previous });
}
