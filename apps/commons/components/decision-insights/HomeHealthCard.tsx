"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { HEALTH_MEASURES, measureHref, measureSentence } from "@/components/decision-insights/healthMeta";
import { sideTitle, textAction } from "@/components/home/styles";
import { useHealthForHome } from "@/hooks/useDecisionInsights";

// Home's decision health (FRD F12, FR-36): a short list for each workspace
// with anything to look at, its non-zero counts linking to their lists. With
// every count at zero (or while loading, or on an error) Home shows nothing:
// the health page itself carries the details and the retry.
export function HomeHealthCard() {
  const health = useHealthForHome();
  const workspaces = health.data?.workspaces ?? [];
  if (!workspaces.length) return null;

  return <section aria-labelledby="home-health-heading" className="min-w-0">
    <h2 id="home-health-heading" className={sideTitle}>Decision health</h2>
    <ul className="m-0 mt-3 list-none p-0">
      {workspaces.map((workspace) => <li key={workspace.id} className="min-w-0 border-t border-border py-3">
        <article aria-labelledby={`health-${workspace.id}`} className="min-w-0">
          <div className="flex min-w-0 items-baseline justify-between gap-3">
            <h3 id={`health-${workspace.id}`} className="m-0 min-w-0 wrap-anywhere text-base font-medium text-text-primary">{workspace.name}</h3>
            <span className="shrink-0 text-sm text-text-secondary">{workspace.total} to look at</span>
          </div>
          <ul className="m-0 mt-1 list-none p-0">
            {HEALTH_MEASURES.filter((measure) => workspace.counts[measure.key] > 0).map((measure) => <li key={measure.key}>
              <Link href={measureHref(workspace.id, measure)} className="canopy-row group flex min-h-9 pointer-coarse:min-h-11 items-center justify-between gap-3 text-sm text-text-secondary hover:bg-surface-hover hover:text-text-primary pointer-coarse:min-h-11">
                <span className="min-w-0">{measureSentence(measure, workspace.counts[measure.key])}</span>
                <ArrowRight aria-hidden="true" size={15} className="shrink-0" />
              </Link>
            </li>)}
          </ul>
          <Link href={`/workspace/${workspace.id}/decisions/health`} className={`${textAction} text-sm`}>Open decision health<span className="sr-only"> for {workspace.name}</span></Link>
        </article>
      </li>)}
    </ul>
  </section>;
}
