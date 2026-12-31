"use client";

import { Gavel } from "lucide-react";
import Link from "next/link";

import { ERROR_COPY } from "@/lib/pages/labels";
import { useDecisionCard } from "./useDecisionCards";

// The inline decision chip's node view (knowledge FRD, FR-29): the decision's
// status and question, live, opening the record. A chip counts as a reference
// (derive records it as DECISION_LINK), so the decision's "Pages" lists the
// page (FR-32, FR-33). The page id comes from the editor's options; without
// it the chip cannot ask for its card and shows a plain link.
export type DecisionChipViewProps = { workspaceId: string; decisionId: string | null; pageId?: string };

const STATUS_WORD = { PROPOSED: "Proposal", DECIDED: "Decided", SUPERSEDED: "Replaced" } as const;
const STATUS_DOT = { PROPOSED: "bg-attention", DECIDED: "bg-live", SUPERSEDED: "bg-border" } as const;
const chip = "inline-flex max-w-full items-baseline gap-1 rounded-md border px-1.5 py-px align-baseline text-[0.92em] leading-snug";

export function DecisionChipView({ workspaceId, decisionId, pageId }: DecisionChipViewProps) {
  if (!decisionId) return <span className={`${chip} border-dashed border-border text-text-muted`}>{ERROR_COPY.decisionDeleted}</span>;
  if (!pageId) return <Link href={`/workspace/${workspaceId}/decisions/${decisionId}`} className={`${chip} border-border-subtle bg-surface-subtle text-brand-link hover:underline`}><Gavel size={12} aria-hidden="true" className="self-center" />Decision</Link>;
  return <LiveDecisionChip workspaceId={workspaceId} decisionId={decisionId} pageId={pageId} />;
}

function LiveDecisionChip({ workspaceId, decisionId, pageId }: { workspaceId: string; decisionId: string; pageId: string }) {
  const { card } = useDecisionCard(pageId, decisionId);
  if (card?.state === "deleted") return <span className={`${chip} border-dashed border-border text-text-muted`}>{ERROR_COPY.decisionDeleted}</span>;
  const status = card?.status ?? null;
  const question = card?.question ?? "Decision";
  return <Link
    href={`/workspace/${workspaceId}/decisions/${decisionId}`}
    data-decision-chip=""
    aria-label={status ? `Decision, ${STATUS_WORD[status]}: ${question}` : `Decision: ${question}`}
    className={`${chip} border-border-subtle bg-surface-subtle font-medium text-text-primary no-underline hover:border-brand-link hover:text-brand-link focus-visible:outline-2 focus-visible:outline-focus-ring`}
  >
    <span aria-hidden="true" className={`size-1.5 shrink-0 self-center rounded-full ${status ? STATUS_DOT[status] : "bg-border"}`} />
    {status ? <span className="shrink-0 text-text-muted">{STATUS_WORD[status]}</span> : null}
    <span className="min-w-0 truncate">{question}</span>
  </Link>;
}
