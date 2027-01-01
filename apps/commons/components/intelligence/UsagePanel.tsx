"use client";

import { useId } from "react";

import { AI_FEATURES, type AiFeature, type UsageSummary } from "@repo/validators/intelligence";
import { ErrorState } from "@/components/common/StateNotice";
import { TableFrame, tableClasses } from "@/components/ui/Canopy";
import { ChartFrame } from "@/components/work/cycles/ChartFrame";
import { AI_COPY, FEATURE_LABELS } from "@/lib/ai/labels";
import { trpc } from "@/lib/trpc/api-client";

// The usage panel for managers (H6 FRD, F1.3, FR-8): today's requests
// against the workspace limit, the last 14 days by day and by feature (a
// chart with its table), and the share of rated outputs marked helpful.
// Counts only: the usage log never holds a question or an answer. Live:
// intelligence.usage refreshes it whenever anyone makes a request.

export const USAGE_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export type UsageDayRow = { day: string; total: number; byFeature: Record<AiFeature, number> };

const emptyFeatures = (): Record<AiFeature, number> => Object.fromEntries(AI_FEATURES.map((feature) => [feature, 0])) as Record<AiFeature, number>;

// Every UTC day of the window, oldest first, with zeros for quiet days.
export function usageDays(summary: UsageSummary, days = USAGE_DAYS, now = new Date()): UsageDayRow[] {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const rows = Array.from({ length: days }, (_, index) => ({ day: new Date(today - (days - 1 - index) * DAY_MS).toISOString().slice(0, 10), total: 0, byFeature: emptyFeatures() }));
  const byDay = new Map(rows.map((row) => [row.day, row]));
  for (const entry of summary.days) {
    const row = byDay.get(entry.day);
    if (!row) continue;
    row.byFeature[entry.feature] += entry.requests;
    row.total += entry.requests;
  }
  return rows;
}

export function featureTotals(rows: UsageDayRow[]): { feature: AiFeature; requests: number }[] {
  return AI_FEATURES.map((feature) => ({ feature, requests: rows.reduce((sum, row) => sum + row.byFeature[feature], 0) }));
}

export const todayLabel = (today: UsageSummary["today"]) => `${today.requests} of ${today.limit} AI requests today`;

export function helpfulLabel(summary: Pick<UsageSummary, "helpfulShare" | "ratings">): string {
  if (summary.helpfulShare === null || !summary.ratings) return "No ratings yet.";
  return `${Math.round(summary.helpfulShare * 100)}% marked helpful (${summary.ratings} ${summary.ratings === 1 ? "rating" : "ratings"})`;
}

const dayLabel = (day: string, style: "short" | "long" = "short") => new Intl.DateTimeFormat(undefined, style === "short"
  ? { day: "numeric", month: "short", timeZone: "UTC" }
  : { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));

function DayBars({ rows }: { rows: UsageDayRow[] }) {
  const max = Math.max(1, ...rows.map((row) => row.total));
  return <div>
    <div className="grid h-32 items-end gap-[2px] sm:gap-1.5" style={{ gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))` }}>
      {rows.map((row) => <div key={row.day} className="group relative flex h-full min-w-0 flex-col items-center justify-end">
        <span className="pointer-events-none absolute bottom-full z-10 mb-1 hidden whitespace-nowrap rounded-[7px] border border-border-subtle bg-surface px-2 py-1 text-[11px] text-text-primary shadow-card group-hover:block">
          {dayLabel(row.day, "long")}: {row.total} {row.total === 1 ? "request" : "requests"}
        </span>
        <span className={`block w-full max-w-7 rounded-t-[4px] ${row.total ? "bg-brand-action" : "bg-surface-active"}`} style={{ height: `${row.total ? Math.max(4, (row.total / max) * 112) : 2}px` }} />
      </div>)}
    </div>
    <div className="mt-1.5 flex justify-between border-t border-border-subtle pt-1.5 text-[11px] text-text-muted">
      <span>{dayLabel(rows[0]!.day)}</span>
      <span>Today</span>
    </div>
  </div>;
}

export function UsagePanel({ workspaceId }: { workspaceId: string }) {
  const titleId = useId();
  const featureTitleId = useId();
  const usage = trpc.intelligence.usage.useQuery({ workspaceId, days: USAGE_DAYS }, { staleTime: 30_000 });
  if (usage.error) {
    if (usage.error.data?.code === "FORBIDDEN" || usage.error.data?.code === "SERVICE_UNAVAILABLE") return null;
    return <div className="mt-5"><ErrorState title="Could not load AI usage" description="Please try again in a moment." onRetry={() => void usage.refetch()} retrying={usage.isFetching} /></div>;
  }
  const summary = usage.data;
  if (!summary) return <p className="m-0 mt-5 text-[0.8125rem] text-text-muted" role="status">Loading AI usage…</p>;
  const rows = usageDays(summary);
  const totals = featureTotals(rows);
  const total = rows.reduce((sum, row) => sum + row.total, 0);
  const share = Math.min(1, summary.today.requests / Math.max(1, summary.today.limit));
  const featureMax = Math.max(1, ...totals.map((row) => row.requests));

  return <section aria-labelledby={titleId} className="mt-5 border-t border-border-subtle pt-5">
    <h3 id={titleId} className="m-0 text-sm font-medium text-text-primary">Usage</h3>
    <div className="mt-3 grid gap-3 sm:grid-cols-2">
      <div className="rounded-[12px] border border-border-subtle bg-surface-subtle px-4 py-3">
        <p className="m-0 text-xs text-text-muted">Today (UTC)</p>
        <p className="m-0 mt-1 text-[0.9375rem] font-medium tabular-nums text-text-primary">{todayLabel(summary.today)}</p>
        <div role="progressbar" aria-label="AI requests today" aria-valuemin={0} aria-valuemax={summary.today.limit} aria-valuenow={summary.today.requests} className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-active">
          <span className={`block h-full rounded-full ${share >= 0.9 ? "bg-attention" : "bg-brand-action"}`} style={{ width: `${share * 100}%` }} />
        </div>
      </div>
      <div className="rounded-[12px] border border-border-subtle bg-surface-subtle px-4 py-3">
        <p className="m-0 text-xs text-text-muted">Feedback, last {USAGE_DAYS} days</p>
        <p className="m-0 mt-1 text-[0.9375rem] font-medium text-text-primary">{helpfulLabel(summary)}</p>
      </div>
    </div>
    {total === 0
      ? <p className="m-0 mt-4 text-[0.8125rem] text-text-muted">{AI_COPY.noUsage}</p>
      : <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <ChartFrame
          title={`Last ${USAGE_DAYS} days`}
          titleId={titleId + "-days"}
          summary={`${total} AI ${total === 1 ? "request" : "requests"} in the last ${USAGE_DAYS} days, at most ${Math.max(...rows.map((row) => row.total))} on one day.`}
          chart={<DayBars rows={rows} />}
          table={<TableFrame label={`AI requests per day, last ${USAGE_DAYS} days`}>
            <table className={tableClasses.table}>
              <thead><tr>
                <th scope="col" className={tableClasses.th}>Day</th>
                {AI_FEATURES.map((feature) => <th key={feature} scope="col" className={`${tableClasses.th} text-right`}>{FEATURE_LABELS[feature]}</th>)}
                <th scope="col" className={`${tableClasses.th} text-right`}>Total</th>
              </tr></thead>
              <tbody>{[...rows].reverse().map((row) => <tr key={row.day} className={tableClasses.row}>
                <th scope="row" className={`${tableClasses.td} whitespace-nowrap text-left font-normal`}>{dayLabel(row.day, "long")}</th>
                {AI_FEATURES.map((feature) => <td key={feature} className={`${tableClasses.td} text-right tabular-nums`}>{row.byFeature[feature]}</td>)}
                <td className={`${tableClasses.td} text-right font-medium tabular-nums`}>{row.total}</td>
              </tr>)}</tbody>
            </table>
          </TableFrame>}
        />
        <section aria-labelledby={featureTitleId} className="min-w-0">
          <h3 id={featureTitleId} className="m-0 font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">By feature</h3>
          <ul className="m-0 mt-3 list-none space-y-2.5 p-0">
            {totals.map((row) => <li key={row.feature} className="min-w-0">
              <div className="flex items-baseline justify-between gap-3 text-[0.8125rem]">
                <span className="text-text-secondary">{FEATURE_LABELS[row.feature]}</span>
                <span className="tabular-nums text-text-primary">{row.requests}</span>
              </div>
              <span aria-hidden="true" className="mt-1 block h-1.5 overflow-hidden rounded-full bg-surface-active">
                <span className="block h-full rounded-full bg-brand-action" style={{ width: `${(row.requests / featureMax) * 100}%` }} />
              </span>
            </li>)}
          </ul>
        </section>
      </div>}
  </section>;
}
