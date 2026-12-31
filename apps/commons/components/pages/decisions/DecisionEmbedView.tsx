"use client";

import { ArrowRight, CircleSlash, Gavel, RefreshCw } from "lucide-react";
import Link from "next/link";

import { DECISION_TYPE_LABELS, type DecisionType } from "@repo/validators/decision-templates";
import type { DecisionCard } from "@repo/validators/page";
import { DecisionStatus } from "@/components/decision/decisionUI";
import { ERROR_COPY, formatDay } from "@/lib/pages/labels";
import { reviewProgress } from "./decisionCopy";
import { useDecisionCard } from "./useDecisionCards";

// The decision embed's node view (knowledge FRD, F7 step 1, FR-28): the live
// record as a card (type, question, status, outcome once decided, owner,
// review progress and revisit date), "Superseded by …" linking to the
// replacement, or "This decision was deleted". The card follows every change
// to the decision without a refresh (useDecisionCard, live through
// pageLink.embeds).
export type DecisionEmbedViewProps = { workspaceId: string; pageId: string; decisionId: string | null; selected?: boolean };

const frame = "my-2 w-full min-w-0 rounded-xl border bg-surface text-left shadow-card";

export function DecisionEmbedView({ workspaceId, pageId, decisionId, selected }: DecisionEmbedViewProps) {
  const { card, loading, failed, retry } = useDecisionCard(pageId, decisionId);
  const ring = selected ? "ring-2 ring-focus-ring ring-offset-2 ring-offset-canvas" : "";

  if (!decisionId || card?.state === "deleted") {
    return <div role="group" aria-label="Decision" data-decision-embed="" className={`${frame} ${ring} flex items-center gap-3 border-dashed border-border px-4 py-3 text-sm text-text-muted`}>
      <CircleSlash size={16} aria-hidden="true" className="shrink-0" />
      <span>{ERROR_COPY.decisionDeleted}</span>
    </div>;
  }
  if (failed) {
    return <div role="group" aria-label="Decision" data-decision-embed="" className={`${frame} ${ring} flex flex-wrap items-center gap-3 border-border-subtle px-4 py-3 text-sm text-text-secondary`}>
      <Gavel size={16} aria-hidden="true" className="shrink-0 text-text-muted" />
      <span className="min-w-0 flex-1">This decision could not be loaded.</span>
      <button type="button" onClick={retry} className="inline-flex min-h-9 items-center gap-1.5 rounded-[9px] px-2.5 text-[0.8125rem] font-medium text-brand-link hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring">
        <RefreshCw size={14} aria-hidden="true" /> Try again
      </button>
    </div>;
  }
  if (loading || !card) {
    return <div role="group" aria-label="Decision" aria-busy="true" data-decision-embed="" className={`${frame} ${ring} border-border-subtle px-4 py-4`}>
      <span className="sr-only">Loading decision…</span>
      <div aria-hidden="true" className="h-3 w-24 animate-pulse rounded bg-surface-subtle motion-reduce:animate-none" />
      <div aria-hidden="true" className="mt-3 h-4 w-3/4 animate-pulse rounded bg-surface-subtle motion-reduce:animate-none" />
    </div>;
  }
  return <DecisionEmbedCard workspaceId={workspaceId} card={card} className={ring} />;
}

// The card itself, for a decision the server returned in the "ok" state.
export function DecisionEmbedCard({ workspaceId, card, className = "" }: { workspaceId: string; card: DecisionCard; className?: string }) {
  const href = `/workspace/${workspaceId}/decisions/${card.id}`;
  const progress = reviewProgress(card.reviews);
  const typeLabel = card.type && card.type in DECISION_TYPE_LABELS ? DECISION_TYPE_LABELS[card.type as DecisionType] : null;
  const meta = [
    card.owner ? `Owner ${card.owner.label}` : null,
    progress,
    card.revisitAt ? `Revisit ${formatDay(card.revisitAt)}` : null,
  ].filter((item): item is string => Boolean(item));
  const superseded = card.status === "SUPERSEDED";

  return <div role="group" aria-label={`Decision: ${card.question ?? ""}`} data-decision-embed="" className={`${frame} ${superseded ? "border-border-subtle" : "border-callout-line"} px-4 py-3.5 sm:px-5 ${className}`}>
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Gavel size={14} aria-hidden="true" className="shrink-0 text-brand-link" />
      <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-brand-link">{typeLabel ? `${typeLabel} decision` : "Decision"}</span>
      {card.status ? <DecisionStatus status={card.status} /> : null}
    </div>
    <Link href={href} className={`mt-1.5 block min-w-0 text-[0.98rem] font-semibold leading-snug wrap-anywhere hover:text-brand-link hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${superseded ? "text-text-secondary" : "text-text-primary"}`}>
      {card.question}
    </Link>
    {card.outcome ? <p className="mt-1.5 line-clamp-3 whitespace-pre-line text-sm leading-6 text-text-secondary wrap-anywhere">
      <span className="font-medium text-text-primary">Outcome: </span>{card.outcome}
    </p> : null}
    {card.supersededBy ? <p className="mt-2 flex min-w-0 items-start gap-1.5 text-sm text-text-secondary">
      <ArrowRight size={14} aria-hidden="true" className="mt-1 shrink-0" />
      <span className="min-w-0 wrap-anywhere">Superseded by <Link href={`/workspace/${workspaceId}/decisions/${card.supersededBy.id}`} className="font-medium text-brand-link hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">{card.supersededBy.question}</Link></span>
    </p> : null}
    {meta.length ? <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-text-muted">
      {meta.map((item) => <span key={item} className="wrap-anywhere">{item}</span>)}
    </p> : null}
  </div>;
}
