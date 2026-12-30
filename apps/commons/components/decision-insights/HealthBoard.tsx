"use client";

import Link from "next/link";
import { ArrowRight, CircleCheck } from "lucide-react";

import { timeAgo } from "@/components/activity/RecentActivity";
import { ErrorState } from "@/components/common/StateNotice";
import { HEALTH_MEASURES, measureHref, type HealthCounts } from "@/components/decision-insights/healthMeta";
import { SectionLabel } from "@/components/ui/Canopy";
import { PageIntro } from "@/components/ui/PageIntro";
import { useDecisionHealth } from "@/hooks/useDecisionInsights";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";

export function MeasureCard({ workspaceId, measure, count }: { workspaceId: string; measure: (typeof HEALTH_MEASURES)[number]; count: number }) {
  const needs = count > 0;
  const action = measure.filter ? "Open the list" : "Open discussions";
  return <Link
    href={measureHref(workspaceId, measure)}
    className={`canopy-lift group flex h-full min-w-0 flex-col rounded-[14px] border bg-surface p-4 shadow-card focus-visible:outline-2 focus-visible:outline-focus-ring sm:p-5 ${needs ? "border-attention/40" : "border-border-subtle"}`}
  >
    <span className="flex items-baseline justify-between gap-3">
      <span className="text-[0.8125rem] font-medium text-text-primary">{measure.label}</span>
      {needs ? <span className="rounded-md bg-attention-soft px-2 py-0.5 text-xs font-medium text-attention-text">Needs attention</span> : <span className="text-xs text-text-muted">In order</span>}
    </span>
    <span className={`mt-3 font-serif text-[2.75rem] leading-none tabular-nums ${needs ? "text-text-primary" : "text-text-muted"}`}>{count}</span>
    <span className="mt-2 flex-1 text-[0.8125rem] leading-relaxed text-text-secondary">{measure.description}</span>
    <span className="mt-4 inline-flex items-center gap-1.5 text-[0.8125rem] font-medium text-brand-link">
      {action}<ArrowRight size={14} aria-hidden="true" className="transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none" />
    </span>
  </Link>;
}

// Decisions → Health (FRD F12, FR-35): six counts, each opening its list.
export function HealthBoard({ workspaceId }: { workspaceId: string }) {
  const workspace = useWorkspaceDetail(workspaceId);
  const health = useDecisionHealth(workspaceId);
  const counts: HealthCounts | undefined = health.data?.counts;
  const total = health.data?.total ?? 0;

  return <div className="min-w-0">
    <PageIntro
      eyebrow={`${workspace.data?.name ?? "Workspace"} · decision record`}
      title="Decision health"
      meta={health.data ? <>
        <span className={total ? "inline-flex items-center gap-1.5 font-medium text-attention-text" : ""}>
          {total ? <span aria-hidden="true" className="size-[7px] rounded-full bg-attention" /> : null}
          {total ? `${total} thing${total === 1 ? "" : "s"} to look at` : "Everything is in order"}
        </span>
        <span aria-hidden="true">·</span>
        <span suppressHydrationWarning>Checked {timeAgo(health.data.checkedAt)}</span>
      </> : null}
    />

    {health.isLoading ? <div role="status" aria-label="Loading decision health" className="mt-8 grid gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
      {[1, 2, 3, 4, 5, 6].map((card) => <span key={card} aria-hidden="true" className="block h-44 animate-pulse rounded-[14px] bg-surface-active" />)}
    </div> : null}
    {health.error && !health.data ? <div className="mt-8"><ErrorState title="Could not load decision health" description="Please try again in a moment." onRetry={() => void health.refetch()} retrying={health.isFetching} /></div> : null}

    {counts ? <>
      {!total ? <div role="status" className="canopy-rise mt-8 flex items-start gap-3 rounded-2xl border border-callout-line bg-callout px-5 py-4">
        <CircleCheck size={20} aria-hidden="true" className="mt-0.5 shrink-0 text-brand-link" />
        <p className="text-[0.875rem] leading-6 text-text-primary">Everything is in order: no overdue revisits, waiting reviews or open questions.</p>
      </div> : null}
      <section aria-labelledby="health-measures" className="mt-8">
        <SectionLabel id="health-measures" className="mb-3.5">Measures</SectionLabel>
        <ul className="canopy-stagger grid gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
          {HEALTH_MEASURES.map((measure) => <li key={measure.key} className="min-w-0">
            <MeasureCard workspaceId={workspaceId} measure={measure} count={counts[measure.key]} />
          </li>)}
        </ul>
      </section>
      <p className="mt-6 max-w-[70ch] text-xs leading-5 text-text-muted">Replaced and deleted decisions are left out. Dates are due on the day itself; revisit reminders go to each decision&apos;s owner.</p>
    </> : null}
  </div>;
}
