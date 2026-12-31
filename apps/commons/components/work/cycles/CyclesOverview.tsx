"use client";

import Link from "next/link";
import { useId } from "react";

import type { CycleListItem } from "@repo/validators/cycle";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { ButtonLink } from "@/components/ui/Button";
import { LiveDot, StatusPill, TableFrame, tableClasses } from "@/components/ui/Canopy";
import { PageIntro } from "@/components/ui/PageIntro";
import { EMPTY_COPY } from "@/lib/work/labels";
import { trpc } from "@/lib/trpc/api-client";

import { cycleDates, cycleName, daysLeftLabel, lengthLabel, percentLabel, startsInLabel, WEEKDAY_LABELS } from "./cycleFormat";
import { TrendChart } from "./TrendChart";
import { useCycleList, useCycleSettings } from "./useCycles";

// The cycles overview (work FRD, F10.2, FR-45): the current cycle with days
// left, progress and decision throughput so far; upcoming cycles with their
// planned scope; completed cycles newest first with their key figures; and
// the trend of the last six. Full content width: the cycles on the left, the
// trend beside them from 1280 px. Live: cycle.changed and task.changed
// refetch cycle.list and cycle.trend (lib/live/rules.ts).

const progressOf = (cycle: CycleListItem) => (cycle.scope > 0 ? Math.round((cycle.completed / cycle.scope) * 100) : null);

function ProgressBar({ value, label }: { value: number | null; label: string }) {
  return <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? 0} aria-valuetext={value === null ? "No tasks yet" : `${value}% complete`} className="h-2 w-full overflow-hidden rounded-full bg-surface-active">
    <span className="canopy-grow block h-full rounded-full bg-brand-action" style={{ width: `${value ?? 0}%` }} />
  </div>;
}

function CurrentCycle({ workspaceId, cycle, timeZone }: { workspaceId: string; cycle: CycleListItem; timeZone: string | null }) {
  const titleId = useId();
  const progress = progressOf(cycle);
  return <section aria-labelledby={titleId} className="canopy-rise min-w-0 rounded-2xl border border-border-subtle bg-surface p-5 shadow-card sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="m-0 flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted"><LiveDot />Current</p>
        <h2 id={titleId} className="m-0 mt-1.5 font-serif text-[1.75rem] leading-tight text-text-primary">
          <Link href={`/workspace/${workspaceId}/cycles/${cycle.number}`} className="underline-offset-4 hover:underline">{cycleName(cycle.number)}</Link>
        </h2>
        <p className="m-0 mt-1 text-[0.8125rem] text-text-muted">{cycleDates(cycle.startsAt, cycle.endsAt, timeZone)}{cycle.daysLeft !== null ? ` · ${daysLeftLabel(cycle.daysLeft)}` : ""}</p>
      </div>
      <ButtonLink href={`/workspace/${workspaceId}/cycles/${cycle.number}`} size="sm">Open cycle</ButtonLink>
    </div>
    <div className="mt-5">
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-xs text-text-secondary">
        <span>{cycle.completed} of {cycle.scope} tasks done</span>
        <span className="tabular-nums">{percentLabel(progress)}</span>
      </div>
      <ProgressBar value={progress} label={`${cycleName(cycle.number)} progress`} />
    </div>
    <dl className="m-0 mt-5 grid grid-cols-3 gap-2.5">
      {[
        { label: "Scope", value: cycle.scope },
        { label: "Completed", value: cycle.completed },
        { label: "Decisions delivered", value: cycle.decisionsDelivered },
      ].map((item) => <div key={item.label} className="min-w-0 rounded-xl border border-border-subtle bg-surface-subtle px-3 py-2.5">
        <dt className="truncate text-xs text-text-muted">{item.label}</dt>
        <dd className="m-0 mt-0.5 text-lg font-semibold tabular-nums text-text-primary">{item.value}</dd>
      </div>)}
    </dl>
  </section>;
}

function Upcoming({ workspaceId, cycles, timeZone }: { workspaceId: string; cycles: CycleListItem[]; timeZone: string | null }) {
  const titleId = useId();
  if (!cycles.length) return null;
  return <section aria-labelledby={titleId} className="min-w-0">
    <h2 id={titleId} className="m-0 mb-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">Upcoming · {cycles.length}</h2>
    <ul aria-label="Upcoming cycles" className="m-0 grid list-none gap-2.5 p-0 sm:grid-cols-2">
      {cycles.map((cycle) => <li key={cycle.id} className="canopy-row min-w-0 rounded-xl border border-border-subtle bg-surface px-4 py-3.5 shadow-card">
        <div className="flex items-baseline justify-between gap-2">
          <Link href={`/workspace/${workspaceId}/cycles/${cycle.number}`} className="text-sm font-medium text-text-primary underline-offset-4 hover:underline">{cycleName(cycle.number)}</Link>
          <span className="text-xs text-text-muted">{startsInLabel(cycle.startsAt)}</span>
        </div>
        <p className="m-0 mt-1 text-xs text-text-secondary">{cycleDates(cycle.startsAt, cycle.endsAt, timeZone)} · {cycle.scope === 1 ? "1 task planned" : `${cycle.scope} tasks planned`}</p>
      </li>)}
    </ul>
  </section>;
}

function Past({ workspaceId, cycles, timeZone }: { workspaceId: string; cycles: CycleListItem[]; timeZone: string | null }) {
  const titleId = useId();
  return <section aria-labelledby={titleId} className="min-w-0">
    <h2 id={titleId} className="m-0 mb-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">Completed · {cycles.length}</h2>
    {cycles.length
      ? <div className="overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-card"><TableFrame label="Completed cycles">
        <table className={tableClasses.table}>
          <thead><tr>
            <th scope="col" className={tableClasses.th}>Cycle</th>
            <th scope="col" className={`${tableClasses.th} hidden sm:table-cell`}>Dates</th>
            <th scope="col" className={`${tableClasses.th} text-right`}>Tasks completed</th>
            <th scope="col" className={`${tableClasses.th} text-right`}>Decisions delivered</th>
          </tr></thead>
          <tbody>{cycles.map((cycle) => <tr key={cycle.id} className={tableClasses.row}>
            <th scope="row" className={`${tableClasses.td} text-left font-normal`}>
              <Link href={`/workspace/${workspaceId}/cycles/${cycle.number}`} className="font-medium text-text-primary underline-offset-4 hover:text-brand-link hover:underline">{cycleName(cycle.number)}</Link>
              <span className="mt-0.5 block text-xs text-text-muted sm:hidden">{cycleDates(cycle.startsAt, cycle.endsAt, timeZone)}</span>
            </th>
            <td className={`${tableClasses.td} hidden text-text-secondary sm:table-cell`}>{cycleDates(cycle.startsAt, cycle.endsAt, timeZone)}</td>
            <td className={`${tableClasses.td} text-right tabular-nums`}>{cycle.completed}<span className="text-text-muted"> / {cycle.scope}</span></td>
            <td className={`${tableClasses.td} text-right tabular-nums`}>{cycle.decisionsDelivered}</td>
          </tr>)}</tbody>
        </table>
      </TableFrame></div>
      : <p className="m-0 rounded-xl border border-dashed border-border px-4 py-3.5 text-[0.8125rem] text-text-muted">No completed cycles yet. The first report appears when the current cycle ends.</p>}
  </section>;
}

function Trend({ workspaceId, timeZone }: { workspaceId: string; timeZone: string | null }) {
  const titleId = useId();
  const trend = trpc.cycle.trend.useQuery({ workspaceId }, { staleTime: 30_000, retry: false });
  return <section aria-labelledby={titleId} className="min-w-0 rounded-2xl border border-border-subtle bg-surface p-5 shadow-card sm:p-6">
    <h2 id={titleId} className="type-canopy-label m-0">Last six cycles</h2>
    <p className="m-0 mt-1 text-[0.8125rem] leading-5 text-text-muted">Decisions delivered and tasks completed per completed cycle.</p>
    <div className="mt-4">
      {trend.data
        ? trend.data.length ? <TrendChart points={trend.data} timeZone={timeZone} /> : <p className="m-0 text-[0.8125rem] text-text-muted">The trend starts after the first completed cycle.</p>
        : trend.error ? <ErrorState title="Could not load the trend" onRetry={() => void trend.refetch()} retrying={trend.isFetching} /> : <LoadingState label="Loading the trend…" />}
    </div>
  </section>;
}

export function CyclesOverview({ workspaceId }: { workspaceId: string }) {
  const list = useCycleList(workspaceId);
  const settings = useCycleSettings(workspaceId);
  const data = list.data;
  const meta = data?.enabled && settings.data
    ? <>
      <StatusPill tone="decided" className="!py-px text-[11px]">On</StatusPill>
      <span>{lengthLabel(settings.data.weeks)} from {WEEKDAY_LABELS[settings.data.startDay]}</span>
      <span aria-hidden="true">·</span>
      <span>{(settings.data.timeZone ?? "UTC").replaceAll("_", " ")}</span>
      <span aria-hidden="true">·</span>
      <span>{settings.data.rollover ? "Unfinished tasks carry over" : "Unfinished tasks stay"}</span>
    </>
    : data ? <StatusPill tone="neutral" className="!py-px text-[11px]">Off</StatusPill> : null;

  return <div className="w-full min-w-0 max-w-none pb-12">
    <PageIntro
      eyebrow="Work"
      title="Cycles"
      meta={meta}
      actions={settings.data?.canManage ? <ButtonLink href={`/workspace/${workspaceId}/settings#cycles-title`} size="sm">Cycle settings</ButtonLink> : null}
    />
    <div className="mt-6 min-w-0">
      {!data
        ? list.error
          ? list.error.data?.code === "NOT_FOUND"
            ? <EmptyState title="Workspace not found" description="This workspace is unavailable to your account." />
            : <ErrorState title="Could not load cycles" description="Please try again in a moment." onRetry={() => void list.refetch()} retrying={list.isFetching} />
          : <LoadingState label="Loading cycles…" />
        : !data.enabled && !data.past.length
          ? <EmptyState title="Cycles are off" description={EMPTY_COPY.cyclesOff} />
          : <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(20rem,1fr)]">
            <div className="flex min-w-0 flex-col gap-7">
              {!data.enabled ? <p role="status" className="m-0 rounded-xl border border-callout-line bg-callout px-4 py-3 text-[0.8125rem] text-text-primary">{EMPTY_COPY.cyclesOff} Past reports stay readable.</p> : null}
              {data.current ? <CurrentCycle workspaceId={workspaceId} cycle={data.current} timeZone={data.timeZone} /> : null}
              <Upcoming workspaceId={workspaceId} cycles={data.upcoming} timeZone={data.timeZone} />
              <Past workspaceId={workspaceId} cycles={data.past} timeZone={data.timeZone} />
            </div>
            <div className="min-w-0"><Trend workspaceId={workspaceId} timeZone={data.timeZone} /></div>
          </div>}
    </div>
  </div>;
}
