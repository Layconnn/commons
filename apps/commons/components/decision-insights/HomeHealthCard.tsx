"use client";

import Link from "next/link";
import { Activity } from "lucide-react";

import { HEALTH_MEASURES, measureHref, measureSentence } from "@/components/decision-insights/healthMeta";
import { SectionLabel } from "@/components/ui/Canopy";
import { useHealthForHome } from "@/hooks/useDecisionInsights";

// Home's decision health (FRD F12, FR-36): a compact card for each workspace
// with anything to look at, its non-zero counts linking to their lists. With
// every count at zero (or while loading, or on an error) Home shows nothing:
// the health page itself carries the details and the retry.
export function HomeHealthCard() {
  const health = useHealthForHome();
  const workspaces = health.data?.workspaces ?? [];
  if (!workspaces.length) return null;

  return <section aria-labelledby="home-health-heading" className="min-w-0 pt-8">
    <SectionLabel id="home-health-heading" className="mb-3.5">Decision health</SectionLabel>
    <ul className="canopy-stagger grid gap-3.5 lg:grid-cols-2">
      {workspaces.map((workspace) => <li key={workspace.id} className="min-w-0">
        <article aria-labelledby={`health-${workspace.id}`} className="canopy-rise h-full min-w-0 rounded-2xl border border-border-subtle bg-surface p-5 shadow-card sm:px-[22px]">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-attention-soft text-attention-text"><Activity size={16} /></span>
            <h3 id={`health-${workspace.id}`} className="min-w-0 flex-1 wrap-anywhere text-[0.9375rem] font-medium text-text-primary">{workspace.name}</h3>
            <span className="text-xs font-medium text-attention-text">{workspace.total} to look at</span>
          </div>
          <ul className="mt-3.5 flex flex-col gap-1">
            {HEALTH_MEASURES.filter((measure) => workspace.counts[measure.key] > 0).map((measure) => <li key={measure.key}>
              <Link href={measureHref(workspace.id, measure)} className="canopy-row flex min-h-9 items-center justify-between gap-3 rounded-[9px] px-2.5 text-[0.8125rem] text-text-secondary hover:bg-surface-subtle hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring">
                <span className="min-w-0">{measureSentence(measure, workspace.counts[measure.key])}</span>
                <span aria-hidden="true" className="text-text-muted">→</span>
              </Link>
            </li>)}
          </ul>
          <Link href={`/workspace/${workspace.id}/decisions/health`} className="mt-3 inline-flex min-h-9 items-center px-2.5 text-[0.8125rem] font-medium text-brand-link hover:underline">Open decision health<span className="sr-only"> for {workspace.name}</span></Link>
        </article>
      </li>)}
    </ul>
  </section>;
}
