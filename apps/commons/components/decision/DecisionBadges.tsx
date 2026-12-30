import { DoorOpen, FileText, Gauge } from "lucide-react";

import {
  CONFIDENCE_LABELS,
  DECISION_TYPE_LABELS,
  REVERSIBILITY_LABELS,
  type DecisionConfidence,
  type DecisionReversibility,
  type DecisionType,
} from "@repo/validators/decision";

// A decision's type, confidence and reversibility as text badges (signature
// depth FRD, FR-13, FR-19): the words carry the meaning, the icons and tints
// only support them. General is the default type, so lists leave it out
// unless asked (`showGeneral`); the record shows it.
const badge = "inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-px text-[11px] font-medium leading-5";

export const CONFIDENCE_STYLE: Record<DecisionConfidence, string> = {
  LOW: "border-attention/40 bg-attention-soft text-attention-text",
  MEDIUM: "border-border-subtle bg-surface-active text-text-secondary",
  HIGH: "border-border-subtle bg-status-decided text-on-status-decided",
};

export const REVERSIBILITY_STYLE: Record<DecisionReversibility, string> = {
  EASY: "border-border-subtle bg-surface-active text-text-secondary",
  COSTLY: "border-border-subtle bg-surface-active text-text-secondary",
  ONE_WAY: "border-attention/40 bg-attention-soft text-attention-text",
};

export function DecisionBadges({ type, confidence, reversibility, showGeneral = false, className = "" }: {
  type?: DecisionType | null;
  confidence?: DecisionConfidence | null;
  reversibility?: DecisionReversibility | null;
  showGeneral?: boolean;
  className?: string;
}) {
  const showType = Boolean(type && (showGeneral || type !== "GENERAL"));
  if (!showType && !confidence && !reversibility) return null;
  return <span className={`inline-flex min-w-0 flex-wrap items-center gap-1.5 ${className}`}>
    {showType && type ? <span className={`${badge} border-border-subtle bg-surface text-text-primary`}><FileText size={11} aria-hidden="true" /><span className="sr-only">Type: </span>{DECISION_TYPE_LABELS[type]}</span> : null}
    {confidence ? <span className={`${badge} ${CONFIDENCE_STYLE[confidence]}`}><Gauge size={11} aria-hidden="true" />{CONFIDENCE_LABELS[confidence]}</span> : null}
    {reversibility ? <span className={`${badge} ${REVERSIBILITY_STYLE[reversibility]}`}><DoorOpen size={11} aria-hidden="true" />{REVERSIBILITY_LABELS[reversibility]}</span> : null}
  </span>;
}
