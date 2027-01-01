"use client";

import { CornerDownRight } from "lucide-react";
import { useId } from "react";

import type { AskAnswer as AskAnswerValue, DecisionCardView } from "@repo/validators/intelligence";

import { AiFeedback } from "@/components/intelligence/AiFeedback";
import { AiLabel } from "@/components/intelligence/AiLabel";
import { CitedText } from "@/components/intelligence/CitedText";
import { DecisionCard } from "@/components/intelligence/DecisionCard";
import { SourceList } from "@/components/intelligence/SourceList";
import { SectionLabel } from "@/components/ui/Canopy";
import { AI_COPY } from "@/lib/ai/labels";
import { trpc } from "@/lib/trpc/api-client";

import { AskNotFound } from "./AskNotFound";

// One answer (H6 FRD, F4.2 to F4.4, FR-27, FR-15): plain paragraphs with
// numbered citations, cards for the decisions cited, the numbered sources,
// up to three follow-up questions, the AI label and feedback. AI text keeps
// the normal text colour with a small "AI" label and a mint rule on the left.

type RecordData = {
  question: string;
  status: DecisionCardView["status"];
  number?: number | null;
  decidedAt: Date | string | null;
  aiAssisted?: boolean;
  owner?: { label?: string | null } | null;
  replacementDecision?: { id: string; question: string; status: DecisionCardView["status"] } | null;
};

// The card as the answer saved it, with what the record says now: a cited
// decision that is finalized or replaced in another tab updates here live
// (decision.getById follows every decision notice).
export function liveCard(card: DecisionCardView, record: RecordData | undefined): DecisionCardView {
  if (!record) return card;
  return {
    ...card,
    question: record.question,
    status: record.status,
    number: record.number ?? card.number,
    decidedAt: record.decidedAt ? new Date(record.decidedAt).toISOString() : null,
    aiAssisted: record.aiAssisted ?? card.aiAssisted,
    owner: record.owner?.label ?? card.owner,
    replacedBy: record.replacementDecision
      ? { id: record.replacementDecision.id, question: record.replacementDecision.question, status: record.replacementDecision.status }
      : record.status === "SUPERSEDED" ? card.replacedBy : null,
  };
}

function LiveDecisionCard({ workspaceId, card }: { workspaceId: string; card: DecisionCardView }) {
  const record = trpc.decision.getById.useQuery({ workspaceId, decisionId: card.id }, { staleTime: 30_000, retry: false });
  // Deleted since the answer, or no longer readable: the card goes.
  if (record.error?.data?.code === "NOT_FOUND") return null;
  const view = liveCard(card, record.data as RecordData | undefined);
  return <li data-decision-id={view.id} data-status={view.status} className="min-w-0"><DecisionCard card={view} /></li>;
}

export function AskAnswer({ workspaceId, question, answer, onFollowUp, followUpsDisabled = false, sourcesClassName = "" }: {
  workspaceId: string;
  question: string;
  answer: AskAnswerValue;
  onFollowUp?: (question: string) => void;
  followUpsDisabled?: boolean;
  // Where the inline source list shows (the latest answer's moves to the rail on wide screens).
  sourcesClassName?: string;
}) {
  const id = useId();
  if (answer.status === "NOT_FOUND") return <AskNotFound workspaceId={workspaceId} question={question} skippedPrivate={answer.skippedPrivate} />;
  return <div className="min-w-0 border-l-2 border-live pl-4 sm:pl-5">
    <p className="m-0 flex items-center gap-2 text-xs text-text-muted">
      <span className="rounded-[5px] border border-border-subtle bg-surface-subtle px-1.5 py-px font-mono text-[11px] font-medium tracking-[0.06em] text-text-secondary">AI</span>
      {answer.status === "PARTIAL" ? <span>The record answers part of this question.</span> : <span>From the record</span>}
      {answer.cached ? <><span aria-hidden="true">·</span><span>Saved answer</span></> : null}
    </p>
    <div className="mt-2.5 flex flex-col gap-3 text-[0.9375rem] leading-7 text-text-primary">
      {answer.paragraphs.map((paragraph, index) => <CitedText key={index} value={paragraph} sources={answer.sources} />)}
    </div>

    {answer.cards.length ? <section aria-labelledby={`${id}-cards`} className="mt-5">
      <SectionLabel as="h3" id={`${id}-cards`}>{answer.cards.length === 1 ? "Decision cited" : "Decisions cited"}</SectionLabel>
      <ul className="m-0 mt-2 grid list-none gap-2 p-0 md:grid-cols-2">
        {answer.cards.map((card) => <LiveDecisionCard key={card.id} workspaceId={workspaceId} card={card} />)}
      </ul>
    </section> : null}

    <div className={`mt-5 ${sourcesClassName}`}>
      <SourceList sources={answer.sources} skippedPrivate={answer.skippedPrivate} />
    </div>

    {answer.followUps.length ? <section aria-labelledby={`${id}-next`} className="mt-5">
      <SectionLabel as="h3" id={`${id}-next`}>Ask next</SectionLabel>
      <ul className="m-0 mt-2 flex list-none flex-wrap gap-2 p-0">
        {answer.followUps.map((followUp) => <li key={followUp}>
          <button type="button" disabled={followUpsDisabled || !onFollowUp} onClick={() => onFollowUp?.(followUp)}
            className="inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-[9px] border border-border-subtle bg-surface px-3 text-left text-[0.8125rem] text-text-secondary transition-colors duration-150 ease-out hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-60">
            <CornerDownRight size={14} aria-hidden="true" className="shrink-0" /><span className="min-w-0 wrap-anywhere">{followUp}</span>
          </button>
        </li>)}
      </ul>
    </section> : null}

    <footer className="mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border-subtle pt-3">
      <AiLabel text={AI_COPY.answerLabel} />
      <AiFeedback usageId={answer.usageId} feature="ASK" />
    </footer>
  </div>;
}
