"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";

import { Markdown } from "@/components/common/Markdown";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { DecisionBadges } from "@/components/decision/DecisionBadges";
import { DecisionDissent } from "@/components/decision/DecisionDissent";
import { DecisionDate, DecisionStatus } from "@/components/decision/decisionUI";
import { OptionsMatrixView } from "@/components/decision/OptionsMatrix";
import { TemplateFieldsView } from "@/components/decision/TemplateFields";
import { Attachments } from "@/components/files/Attachments";
import { SectionLabel } from "@/components/ui/Canopy";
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

  return <div className="min-w-0 max-w-[60rem] pb-8">
    {back}
    <article className="canopy-rise">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <DecisionStatus status={record.status} />
        <DecisionBadges type={record.type} confidence={record.confidence} reversibility={record.reversibility} showGeneral />
        {record.number ? <span className="text-xs text-text-muted">Decision {record.number}</span> : null}
      </div>
      <h1 className="type-canopy-title mt-3 max-w-[22ch] text-[2.125rem] wrap-anywhere sm:text-[2.875rem]">{record.question}</h1>
      <p className="mt-4 text-sm text-text-muted">Proposed by <span className="font-semibold text-text-primary">{record.createdByLabel}</span> · <DecisionDate value={record.createdAt} /></p>
      {record.decidedAt ? <p className="mt-1 text-sm text-text-muted">Finalized <DecisionDate value={record.decidedAt} /></p> : null}
      {record.replacementDecision ? <p className="mt-3 text-sm text-text-secondary">Replaced by <Link href={`/workspace/${workspaceId}/decisions/${record.replacementDecision.id}`} className="wrap-anywhere font-semibold text-brand-link hover:underline">{record.replacementDecision.question}</Link></p> : null}
      <section aria-labelledby="guest-outcome" className="mt-7 border-y border-border py-5">
        <SectionLabel id="guest-outcome">{record.status === "PROPOSED" ? "Proposed outcome" : "Outcome"}</SectionLabel>
        <div className="mt-2 wrap-anywhere text-[1.25rem] leading-snug text-text-primary">{record.outcome ? <Markdown text={record.outcome} /> : <span className="text-base text-text-muted">Not recorded yet.</span>}</div>
      </section>
      <TemplateFieldsView record={record} />
      {record.attachments.length ? <section aria-labelledby="guest-files" className="mt-7"><SectionLabel id="guest-files">Files</SectionLabel><Attachments attachments={record.attachments} /></section> : null}
      <OptionsMatrixView value={record.optionsMatrix} />
    </article>
    <DecisionDissent workspaceId={workspaceId} decisionId={decisionId} record={record} />
  </div>;
}
