"use client";

import { formatAdrNumber } from "@/lib/work/adr";

// "Decision 7" by a decision's title (work FRD, F16.1, FR-71). The number is
// the workspace's own sequence, the one an ADR file and Cmd-K ("D7") use.
export type DecisionNumberProps = { number: number | null };

export function DecisionNumber({ number }: DecisionNumberProps) {
  if (!number) return null;
  return <span className="inline-flex items-center rounded-md border border-border-subtle bg-surface-subtle px-1.5 py-px font-mono text-[11px] font-medium tracking-[0.04em] text-text-secondary" title={`ADR ${formatAdrNumber(number)}`}>
    Decision {number}
  </span>;
}
