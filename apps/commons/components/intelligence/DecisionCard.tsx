"use client";

import Link from "next/link";

import type { DecisionCardView } from "@repo/validators/intelligence";
import { DECISION_TYPE_LABELS } from "@repo/validators/decision-templates";
import { StatusPill, type StatusTone } from "@/components/ui/Canopy";
import { AI_COPY } from "@/lib/ai/labels";

// A decision as a card (H6 FRD, FR-15, F4.2): number or question, status
// chip, owner, decided date, one-line reason, dissent and "Replaced by", from
// the database, never from model text. The chips match the decision list.

const STATUS: Record<DecisionCardView["status"], { tone: StatusTone; label: string }> = {
  PROPOSED: { tone: "proposal", label: "Proposal" },
  DECIDED: { tone: "decided", label: "Decided" },
  SUPERSEDED: { tone: "replaced", label: "Replaced" },
};

const dayOf = (value: string) => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(new Date(value));

// The replacement lives beside the card's decision: same workspace route.
export function replacementHref(href: string, id: string): string {
  return href.replace(/\/decisions\/[^/?#]+/, `/decisions/${id}`);
}

export function DecisionCard({ card }: { card: DecisionCardView }) {
  const status = STATUS[card.status];
  const meta = [
    card.owner ? `Owner ${card.owner}` : null,
    card.decidedAt ? `Decided ${dayOf(card.decidedAt)}` : null,
    card.dissentCount ? `${card.dissentCount} ${card.dissentCount === 1 ? "dissent" : "dissents"}` : null,
  ].filter(Boolean);
  return <article className="min-w-0 rounded-[14px] border border-border-subtle bg-surface p-4 shadow-card">
    <div className="flex flex-wrap items-center gap-2">
      <StatusPill tone={status.tone} className="!py-px text-[11px]">{status.label}</StatusPill>
      <span className="text-xs text-text-muted">{DECISION_TYPE_LABELS[card.type]}{card.number ? ` · Decision ${card.number}` : ""}</span>
      {card.aiAssisted ? <span className="text-xs text-text-muted">· {AI_COPY.aiAssisted}</span> : null}
    </div>
    <h4 className="m-0 mt-2 text-[0.9375rem] font-medium leading-6 text-text-primary">
      <Link href={card.href} className="wrap-anywhere underline-offset-4 hover:text-brand-link hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">{card.question}</Link>
    </h4>
    {card.reason ? <p className="m-0 mt-1 line-clamp-2 text-[0.8125rem] leading-5 text-text-secondary">{card.reason}</p> : null}
    {meta.length ? <p className="m-0 mt-2 text-xs text-text-muted">{meta.join(" · ")}</p> : null}
    {card.replacedBy ? <p className="m-0 mt-2 text-xs text-text-secondary">
      Replaced by <Link href={replacementHref(card.href, card.replacedBy.id)} className="wrap-anywhere text-brand-link underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">{card.replacedBy.question}</Link>
    </p> : null}
  </article>;
}
