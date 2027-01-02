"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";

import { Markdown } from "@/components/common/Markdown";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { DecisionBadges } from "@/components/decision/DecisionBadges";
import { DecisionDissent } from "@/components/decision/DecisionDissent";
import { DecisionDay, DecisionStatus } from "@/components/decision/decisionUI";
import { DecisionAlternatives, DecisionFollowUpText, DecisionWhy } from "@/components/decision/DecisionWhy";
import { recordHeading } from "@/components/decision/recordStyles";
import { Attachments } from "@/components/files/Attachments";
import { useDecisionDetail } from "@/hooks/useDecision";

// A decision as a guest reads it (H7 FR-20): the record itself and its
// dissent notes, where they can add their own. The actions and the panels
// that lead into the rest of the workspace are the members' page's.
export function GuestDecisionView({ workspaceId, decisionId }: { workspaceId: string; decisionId: string }) {
  const decision = useDecisionDetail(workspaceId, decisionId);
  const record = decision.data;
  const code = decision.error?.data?.code;
  const back = <Link href={`/workspace/${workspaceId}/shared`} className="mb-5 inline-flex min-h-9 items-center gap-2 text-sm font-semibold text-brand-link hover:underline focus-visible:outline-[3px] focus-visible:outline-focus-ring"><ArrowLeft size={16} aria-hidden="true" /> Shared with you</Link>;

  if (code === "NOT_FOUND" || code === "FORBIDDEN") {
    return <div className="min-w-0">{back}{record
      ? <EmptyState title="This was unshared with you." description="Ask the person who invited you if you still need it." />
      : <EmptyState title="Decision not found" description="It may not be shared with you." />}</div>;
  }
  if (!record) {
    return <div className="min-w-0">{back}{decision.error
      ? <ErrorState title="Could not load this decision" description="Please try again in a moment." onRetry={() => void decision.refetch()} retrying={decision.isFetching} />
      : <LoadingState label="Loading decision..." />}</div>;
  }

  return <div className="min-w-0 pb-8">
    {back}
    <article className="canopy-rise">
      <h1 className="type-canopy-title m-0 max-w-[26ch] text-[2.125rem] wrap-anywhere sm:text-[2.875rem]">{record.question}</h1>
      {record.decidedAt ? <p className="mt-3 text-[1.0625rem] text-text-secondary">Decided on <DecisionDay value={record.decidedAt} /></p> : null}
      <p className={`${record.decidedAt ? "mt-1 text-sm" : "mt-3 text-[1.0625rem]"} text-text-secondary`}>Proposed on <DecisionDay value={record.createdAt} /> by <span className="font-semibold text-text-primary">{record.createdByLabel}</span></p>
      <div className="mt-4 flex min-w-0 flex-wrap items-center gap-2">
        <DecisionStatus status={record.status} />
        <DecisionBadges type={record.type} confidence={record.confidence} reversibility={record.reversibility} showGeneral />
        {record.number ? <span className="text-xs text-text-secondary">Decision {record.number}</span> : null}
      </div>
      {record.replacementDecision ? <p className="mt-4 text-sm text-text-secondary">Replaced by <Link href={`/workspace/${workspaceId}/decisions/${record.replacementDecision.id}`} className="wrap-anywhere font-semibold text-brand-link underline decoration-1 underline-offset-4 hover:decoration-2">{record.replacementDecision.question}</Link></p> : null}
      <div className="mt-10 grid min-w-0 items-start gap-x-12 gap-y-12 min-[1080px]:grid-cols-[minmax(0,1fr)_306px]">
        <div className="flex min-w-0 flex-col gap-11">
          <section aria-labelledby="guest-outcome" className="min-w-0">
            <h2 id="guest-outcome" className={recordHeading}>{record.status === "PROPOSED" ? "Proposed outcome" : "Outcome"}</h2>
            <div className="mt-2.5 max-w-[60ch] wrap-anywhere text-[1.1875rem] leading-normal text-text-primary">{record.outcome ? <Markdown text={record.outcome} /> : <span className="text-base text-text-secondary">Not recorded yet.</span>}</div>
          </section>
          <DecisionWhy record={record} />
          <DecisionAlternatives record={record} />
          <DecisionFollowUpText record={record} />
          {record.attachments.length ? <section aria-labelledby="guest-files" className="min-w-0"><h2 id="guest-files" className={recordHeading}>Files</h2><Attachments attachments={record.attachments} /></section> : null}
        </div>
        {/* A proposal has no dissent to show. */}
        {record.status === "PROPOSED" ? null : <aside aria-label="About this decision" className="min-w-0 border-border max-[1079px]:border-t max-[1079px]:pt-9 min-[1080px]:border-l min-[1080px]:pl-10">
          <DecisionDissent workspaceId={workspaceId} decisionId={decisionId} record={record} />
        </aside>}
      </div>
    </article>
  </div>;
}
