"use client";

import { ArrowRight, CircleCheck } from "lucide-react";

import { timeAgo } from "@/components/activity/RecentActivity";
import { ErrorState } from "@/components/common/StateNotice";
import { HEALTH_MEASURES, measureHref, type HealthCounts } from "@/components/decision-insights/healthMeta";
import { useListNotice } from "@/components/common/useListNotice";
import { StatusPill } from "@/components/ui/Canopy";
import { DataTable, RowLink, RowTitle } from "@/components/ui/DataTable";
import { PageIntro } from "@/components/ui/PageIntro";
import { metaDot, metaLine } from "@/components/ui/metaLine";
import { useDecisionHealth } from "@/hooks/useDecisionInsights";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";

// Decisions → Health (FRD F12, FR-35): the counts, each opening its list.
export function HealthBoard({ workspaceId }: { workspaceId: string }) {
  const workspace = useWorkspaceDetail(workspaceId);
  const health = useDecisionHealth(workspaceId);
  const counts: HealthCounts | undefined = health.data?.counts;
  const total = health.data?.total ?? 0;
  const { copyAction, notice } = useListNotice();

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

    {health.isLoading ? <div role="status" aria-label="Loading decision health" className="mt-8 space-y-2">
      {[1, 2, 3, 4, 5, 6].map((card) => <span key={card} aria-hidden="true" className="block h-14 animate-pulse rounded-sm bg-surface-active" />)}
    </div> : null}
    {health.error && !health.data ? <div className="mt-8"><ErrorState title="Could not load decision health" description="Please try again in a moment." onRetry={() => void health.refetch()} retrying={health.isFetching} /></div> : null}

    {counts ? <>
      {!total ? <div role="status" className="canopy-rise mt-8 flex items-start gap-3 border-y border-border py-5">
        <CircleCheck size={20} aria-hidden="true" className="mt-0.5 shrink-0 text-brand-link" />
        <p className="m-0 text-text-primary">Everything is in order: no overdue revisits, waiting reviews or open questions.</p>
      </div> : null}
      <section aria-labelledby="health-measures" className="mt-8">
        <h2 id="health-measures" className="type-section-title m-0 mb-4">Measures</h2>
        <DataTable
          label="Measures"
          rows={[...HEALTH_MEASURES]}
          rowKey={(measure) => measure.key}
          rowName={(measure) => measure.label}
          columns={[
            { key: "measure", header: "Measure", cell: (measure) => <RowTitle><RowLink href={measureHref(workspaceId, measure)}>{measure.label}</RowLink></RowTitle> },
            { key: "count", header: "Count", width: "w-20", align: "right", cell: (measure) => <span className={counts[measure.key] ? "font-semibold text-text-primary" : ""}>{counts[measure.key]}</span> },
            { key: "state", header: "State", width: "w-36", from: "sm", cell: (measure) => <StatusPill tone={counts[measure.key] ? "attention" : "neutral"}>{counts[measure.key] ? "Needs attention" : "In order"}</StatusPill> },
            { key: "what", header: "What it counts", width: "w-[30%]", from: "xl", cell: (measure) => measure.description },
          ]}
          button={(measure) => ({ key: "open", label: measure.filter ? "Open the list" : "Open discussions", icon: ArrowRight, href: measureHref(workspaceId, measure) })}
          actions={(measure) => [copyAction(measureHref(workspaceId, measure))]}
        />
        {notice}
      </section>
      <p className="mt-6 max-w-[70ch] text-sm text-text-muted">Replaced and deleted decisions are left out. Dates are due on the day itself; revisit reminders go to each decision&apos;s owner.</p>
    </> : null}
  </div>;
}
