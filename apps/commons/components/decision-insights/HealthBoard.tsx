"use client";

import Link from "next/link";
import { ArrowRight, CircleCheck } from "lucide-react";

import { timeAgo } from "@/components/activity/RecentActivity";
import { ErrorState } from "@/components/common/StateNotice";
import { HEALTH_MEASURES, measureHref, type HealthCounts } from "@/components/decision-insights/healthMeta";
import { PageIntro } from "@/components/ui/PageIntro";
import { metaDot, metaLine } from "@/components/ui/metaLine";
import { useDecisionHealth } from "@/hooks/useDecisionInsights";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";

export function MeasureCard({ workspaceId, measure, count }: { workspaceId: string; measure: (typeof HEALTH_MEASURES)[number]; count: number }) {
  const needs = count > 0;
  const action = measure.filter ? "Open the list" : "Open discussions";
  return <Link
    href={measureHref(workspaceId, measure)}
    className={`group flex h-full min-w-0 flex-col border-t pb-3 pt-5 focus-visible:outline-2 focus-visible:outline-focus-ring ${needs ? "border-control-border" : "border-border"}`}
  >
    <span className="flex items-baseline justify-between gap-3">
      <span className="text-base font-semibold text-text-primary">{measure.label}</span>
      {needs ? <span className="shrink-0 rounded-sm bg-attention-soft px-2 py-0.5 text-xs font-semibold text-attention-text">Needs attention</span> : <span className="shrink-0 text-xs text-text-muted">In order</span>}
    </span>
    <span className={`mt-3 font-serif text-[2.75rem] leading-none tabular-nums ${needs ? "text-text-primary" : "text-text-muted"}`}>{count}</span>
    <span className="mt-2 flex-1 text-text-secondary">{measure.description}</span>
    <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-brand-link underline decoration-1 underline-offset-4 group-hover:decoration-2">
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
      meta={health.data ? <div className={metaLine}>
        <span className={total ? "inline-flex items-center gap-1.5 font-medium text-attention-text" : ""}>
          {total ? <span aria-hidden="true" className="size-[7px] bg-attention" /> : null}
          {total ? `${total} thing${total === 1 ? "" : "s"} to look at` : "Everything is in order"}
        </span>
        <span suppressHydrationWarning className={metaDot}>Checked {timeAgo(health.data.checkedAt)}</span>
      </div> : null}
    />

    {health.isLoading ? <div role="status" aria-label="Loading decision health" className="mt-8 grid gap-x-8 gap-y-8 sm:grid-cols-2 xl:grid-cols-3">
      {[1, 2, 3, 4, 5, 6].map((card) => <span key={card} aria-hidden="true" className="block h-44 animate-pulse rounded-sm bg-surface-active" />)}
    </div> : null}
    {health.error && !health.data ? <div className="mt-8"><ErrorState title="Could not load decision health" description="Please try again in a moment." onRetry={() => void health.refetch()} retrying={health.isFetching} /></div> : null}

    {counts ? <>
      {!total ? <div role="status" className="canopy-rise mt-8 flex items-start gap-3 border-y border-border py-5">
        <CircleCheck size={20} aria-hidden="true" className="mt-0.5 shrink-0 text-brand-link" />
        <p className="m-0 text-text-primary">Everything is in order: no overdue revisits, waiting reviews or open questions.</p>
      </div> : null}
      <section aria-labelledby="health-measures" className="mt-8">
        <h2 id="health-measures" className="type-section-title m-0 mb-4">Measures</h2>
        <ul className="canopy-stagger m-0 list-none p-0 grid gap-x-8 gap-y-8 sm:grid-cols-2 xl:grid-cols-3">
          {HEALTH_MEASURES.map((measure) => <li key={measure.key} className="min-w-0">
            <MeasureCard workspaceId={workspaceId} measure={measure} count={counts[measure.key]} />
          </li>)}
        </ul>
      </section>
      <p className="mt-6 max-w-[70ch] text-sm text-text-muted">Replaced and deleted decisions are left out. Dates are due on the day itself; revisit reminders go to each decision&apos;s owner.</p>
    </> : null}
  </div>;
}
