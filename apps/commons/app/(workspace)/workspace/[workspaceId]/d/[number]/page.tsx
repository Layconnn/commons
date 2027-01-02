"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect } from "react";

import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { useDecisionByNumber } from "@/hooks/useAdr";

// A decision by its number (work FRD, FR-71): /workspace/<id>/d/7, where
// Cmd-K's "decision 7" and "D7" lead. It opens the record, or says the
// number has no decision.
export default function DecisionByNumberRoute() {
  const { workspaceId, number: raw } = useParams<{ workspaceId: string; number: string }>();
  const router = useRouter();
  const number = /^\d{1,7}$/.test(raw) && Number(raw) >= 1 ? Number(raw) : null;
  const found = useDecisionByNumber(workspaceId, number);
  const decisionId = found.data?.decisionId;

  useEffect(() => {
    if (decisionId) router.replace(`/workspace/${workspaceId}/decisions/${decisionId}`);
  }, [decisionId, router, workspaceId]);

  if (number !== null && !found.error) return <div className="py-10"><LoadingState label={`Opening decision ${number}...`} /></div>;
  const missing = number === null || found.error?.data?.code === "NOT_FOUND";
  return <div className="max-w-[52rem] space-y-4 py-6">
    <ErrorState
      title={missing ? `Decision ${raw} not found` : "Could not open this decision"}
      description={missing ? "It may have been deleted, or it belongs to another workspace." : "Check your connection and try again."}
      onRetry={missing ? undefined : () => void found.refetch()}
      retrying={found.isFetching}
    />
    <Link href={`/workspace/${workspaceId}/decisions`} className="inline-flex min-h-9 items-center text-sm font-semibold text-brand-link hover:underline">All decisions</Link>
  </div>;
}
