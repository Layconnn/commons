"use client";

import Link from "next/link";

import type { CycleReport } from "@repo/validators/cycle";

import { leadLabel, percentLabel } from "./cycleFormat";

// Decision throughput (work FRD, F11.3, FR-44): what Commons measures that a
// task tracker cannot. Served, advanced, delivered and decided in the cycle,
// median days from decided to delivered, the share of completed tasks that
// serve a decision, and the decisions delivered with their lead times.

export function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return <div className="min-w-0 rounded-xl border border-border-subtle bg-surface-subtle px-3.5 py-3">
    <dt className="truncate text-xs text-text-muted">{label}</dt>
    <dd className="m-0 mt-1 text-[1.375rem] font-semibold leading-7 tabular-nums text-text-primary">{value}</dd>
    {hint ? <dd className="m-0 text-[11px] leading-4 text-text-muted">{hint}</dd> : null}
  </div>;
}

export function ThroughputPanel({ workspaceId, throughput, titleId }: { workspaceId: string; throughput: CycleReport["throughput"]; titleId: string }) {
  return <section aria-labelledby={titleId} className="min-w-0 rounded-2xl border border-border-subtle bg-surface p-5 shadow-card sm:p-6">
    <h2 id={titleId} className="type-canopy-label m-0">Decision throughput</h2>
    <p className="m-0 mt-1 text-[0.8125rem] leading-5 text-text-muted">Decisions this cycle&rsquo;s work moved forward and finished.</p>
    <dl className="m-0 mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
      <Stat label="Served" value={throughput.served} hint="decisions with tasks here" />
      <Stat label="Advanced" value={throughput.advanced} hint="with a task completed" />
      <Stat label="Delivered" value={throughput.delivered} hint="all their tasks finished" />
      <Stat label="Decided" value={throughput.decided} hint="in these dates" />
      <Stat label="Median lead time" value={throughput.medianLeadDays === null ? "–" : leadLabel(throughput.medianLeadDays)} hint={throughput.medianLeadDays === null ? "Not enough data" : "decided to delivered"} />
      <Stat label="Tied to a decision" value={percentLabel(throughput.completedWithDecision)} hint="of completed tasks" />
    </dl>
    <h3 className="m-0 mt-5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">Delivered decisions</h3>
    {throughput.deliveredDecisions.length
      ? <ul aria-label="Delivered decisions" className="m-0 mt-2 list-none divide-y divide-border-subtle p-0">
        {throughput.deliveredDecisions.map((decision) => <li key={decision.id} className="flex min-w-0 items-baseline justify-between gap-3 py-2.5">
          <Link href={`/workspace/${workspaceId}/decisions/${decision.id}`} className="min-w-0 text-sm text-text-primary underline-offset-4 wrap-anywhere hover:text-brand-link hover:underline">
            {decision.number !== null ? <span className="mr-1.5 text-xs text-text-muted">Decision {decision.number} ·</span> : null}
            {decision.question}
          </Link>
          <span className="shrink-0 text-xs tabular-nums text-text-secondary">{leadLabel(decision.leadDays)}</span>
        </li>)}
      </ul>
      : <p className="m-0 mt-2 text-[0.8125rem] text-text-muted">No decision was delivered in this cycle yet.</p>}
  </section>;
}
