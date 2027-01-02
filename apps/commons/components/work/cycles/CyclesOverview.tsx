"use client";

import { ArrowUpRight, ChartColumnBig, Link2, Settings } from "lucide-react";
import Link from "next/link";
import { useId } from "react";

import type { CycleListItem } from "@repo/validators/cycle";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { ButtonLink } from "@/components/ui/Button";
import { metaDot, metaLine } from "@/components/ui/metaLine";
import { LiveDot, StatusPill } from "@/components/ui/Canopy";
import { DataTable, type DataColumn } from "@/components/ui/DataTable";
import type { RowAction } from "@/components/ui/RowMenu";
import { useCopyLink } from "@/components/work/useCopyLink";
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
  return <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? 0} aria-valuetext={value === null ? "No tasks yet" : `${value}% complete`} className="h-2 w-full overflow-hidden bg-surface-active">
    <span className="canopy-grow block h-full bg-brand-action" style={{ width: `${value ?? 0}%` }} />
  </div>;
}

function CurrentCycle({ workspaceId, cycle, timeZone }: { workspaceId: string; cycle: CycleListItem; timeZone: string | null }) {
  const titleId = useId();
  const progress = progressOf(cycle);
  return <section aria-labelledby={titleId} className="canopy-rise min-w-0">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="m-0 flex items-center gap-2 text-sm text-text-secondary"><LiveDot />Current</p>
        <h2 id={titleId} className="type-section-title m-0 mt-1.5">
          <Link href={`/workspace/${workspaceId}/cycles/${cycle.number}`} className="underline-offset-4 hover:underline">{cycleName(cycle.number)}</Link>
        </h2>
        <p className="m-0 mt-1 text-text-secondary">{cycleDates(cycle.startsAt, cycle.endsAt, timeZone)}{cycle.daysLeft !== null ? ` · ${daysLeftLabel(cycle.daysLeft)}` : ""}</p>
      </div>
      <ButtonLink href={`/workspace/${workspaceId}/cycles/${cycle.number}`} size="sm">Open cycle</ButtonLink>
    </div>
    <div className="mt-5">
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-sm text-text-secondary">
        <span>{cycle.completed} of {cycle.scope} tasks done</span>
        <span className="tabular-nums">{percentLabel(progress)}</span>
      </div>
      <ProgressBar value={progress} label={`${cycleName(cycle.number)} progress`} />
    </div>
    <dl className="m-0 mt-6 grid grid-cols-3 gap-x-5">
      {[
        { label: "Scope", value: cycle.scope },
        { label: "Completed", value: cycle.completed },
        { label: "Decisions delivered", value: cycle.decisionsDelivered },
      ].map((item) => <div key={item.label} className="min-w-0">
        <dt className="text-sm text-text-secondary">{item.label}</dt>
        <dd className="m-0 mt-1 font-serif text-[1.875rem] leading-none tabular-nums text-text-primary">{item.value}</dd>
      </div>)}
    </dl>
  </section>;
}

type CycleMenu = (cycle: CycleListItem) => RowAction[];

// Cycles as a table: each opens, shows its report and has a link to share.
function CycleTable({ label, workspaceId, cycles, menu, columns }: { label: string; workspaceId: string; cycles: CycleListItem[]; menu: CycleMenu; columns: DataColumn<CycleListItem>[] }) {
  return <DataTable
    label={label}
    rows={cycles}
    rowKey={(cycle) => cycle.id}
    rowName={(cycle) => cycleName(cycle.number)}
    columns={[
      { key: "cycle", header: "Cycle", cell: (cycle) => <Link href={`/workspace/${workspaceId}/cycles/${cycle.number}`} className="font-semibold text-text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring">{cycleName(cycle.number)}</Link> },
      ...columns,
    ]}
    button={(cycle) => ({ key: "open", label: "Open", icon: ArrowUpRight, href: `/workspace/${workspaceId}/cycles/${cycle.number}` })}
    actions={menu}
  />;
}

type ListProps = { workspaceId: string; cycles: CycleListItem[]; timeZone: string | null; menu: CycleMenu };

function Upcoming({ workspaceId, cycles, timeZone, menu }: ListProps) {
  const titleId = useId();
  if (!cycles.length) return null;
  return <section aria-labelledby={titleId} className="min-w-0">
    <h2 id={titleId} className="type-section-title m-0 mb-3">Upcoming · {cycles.length}</h2>
    <CycleTable label="Upcoming cycles" workspaceId={workspaceId} cycles={cycles} menu={menu} columns={[
      { key: "starts", header: "Starts", width: "w-32", from: "sm", cell: (cycle) => startsInLabel(cycle.startsAt) },
      { key: "dates", header: "Dates", width: "w-40", from: "lg", cell: (cycle) => cycleDates(cycle.startsAt, cycle.endsAt, timeZone) },
      { key: "scope", header: "Planned", width: "w-32", from: "lg", cell: (cycle) => cycle.scope === 1 ? "1 task planned" : `${cycle.scope} tasks planned` },
    ]} />
  </section>;
}

function Past({ workspaceId, cycles, timeZone, menu }: ListProps) {
  const titleId = useId();
  return <section aria-labelledby={titleId} className="min-w-0">
    <h2 id={titleId} className="type-section-title m-0 mb-3">Completed · {cycles.length}</h2>
    {cycles.length
      ? <CycleTable label="Completed cycles" workspaceId={workspaceId} cycles={cycles} menu={menu} columns={[
        { key: "dates", header: "Dates", width: "w-40", from: "lg", cell: (cycle) => cycleDates(cycle.startsAt, cycle.endsAt, timeZone) },
        { key: "tasks", header: "Tasks done", width: "w-24", from: "sm", align: "right", cell: (cycle) => <>{cycle.completed}<span className="text-text-muted"> / {cycle.scope}</span></> },
        { key: "decisions", header: "Decisions delivered", width: "w-40", from: "lg", align: "right", cell: (cycle) => cycle.decisionsDelivered },
      ]} />
      : <p className="m-0 border-y border-border py-5 text-text-secondary">No completed cycles yet. The first report appears when the current cycle ends.</p>}
  </section>;
}

function Trend({ workspaceId, timeZone }: { workspaceId: string; timeZone: string | null }) {
  const titleId = useId();
  const trend = trpc.cycle.trend.useQuery({ workspaceId }, { staleTime: 30_000, retry: false });
  return <section aria-labelledby={titleId} className="min-w-0 max-xl:border-t max-xl:border-border max-xl:pt-8 xl:border-l xl:border-border xl:pl-10">
    <h2 id={titleId} className="type-card-title m-0">Last six cycles</h2>
    <p className="m-0 mt-1.5 text-sm text-text-secondary">Decisions delivered and tasks completed per completed cycle.</p>
    <div className="mt-4">
      {trend.data
        ? trend.data.length ? <TrendChart points={trend.data} timeZone={timeZone} /> : <p className="m-0 text-sm text-text-muted">The trend starts after the first completed cycle.</p>
        : trend.error ? <ErrorState title="Could not load the trend" onRetry={() => void trend.refetch()} retrying={trend.isFetching} /> : <LoadingState label="Loading the trend…" />}
    </div>
  </section>;
}

export function CyclesOverview({ workspaceId }: { workspaceId: string }) {
  const list = useCycleList(workspaceId);
  const settings = useCycleSettings(workspaceId);
  const data = list.data;
  const { copyLink, notice } = useCopyLink();
  const menu: CycleMenu = (cycle) => {
    const href = `/workspace/${workspaceId}/cycles/${cycle.number}`;
    return [
      { key: "report", label: "View report", icon: ChartColumnBig, href: `${href}?view=report` },
      { key: "copy", label: "Copy link", icon: Link2, onSelect: () => void copyLink(href) },
      ...(settings.data?.canManage && cycle.state !== "completed" ? [{ key: "settings", label: "Cycle settings", icon: Settings, href: `/workspace/${workspaceId}/settings#cycles-title` }] : []),
    ];
  };
  const meta = data?.enabled && settings.data
    ? <div className={metaLine}>
      <StatusPill tone="decided" className="!py-px text-xs">On</StatusPill>
      <span>{lengthLabel(settings.data.weeks)} from {WEEKDAY_LABELS[settings.data.startDay]}</span>
      <span className={metaDot}>{(settings.data.timeZone ?? "UTC").replaceAll("_", " ")}</span>
      <span className={metaDot}>{settings.data.rollover ? "Unfinished tasks carry over" : "Unfinished tasks stay"}</span>
    </div>
    : data ? <StatusPill tone="neutral" className="!py-px text-xs">Off</StatusPill> : null;

  return <div className="w-full min-w-0 max-w-none pb-12">
    <PageIntro
      eyebrow="Work"
      title="Cycles"
      meta={meta}
      actions={settings.data?.canManage ? <ButtonLink href={`/workspace/${workspaceId}/settings#cycles-title`} size="sm">Cycle settings</ButtonLink> : null}
    />
    <div className="mt-8 min-w-0">
      {!data
        ? list.error
          ? list.error.data?.code === "NOT_FOUND"
            ? <EmptyState title="Workspace not found" description="This workspace is unavailable to your account." />
            : <ErrorState title="Could not load cycles" description="Please try again in a moment." onRetry={() => void list.refetch()} retrying={list.isFetching} />
          : <LoadingState label="Loading cycles…" />
        : !data.enabled && !data.past.length
          ? <EmptyState title="Cycles are off" description={EMPTY_COPY.cyclesOff} />
          : <div className="grid min-w-0 gap-10 xl:grid-cols-[minmax(0,1.6fr)_minmax(20rem,1fr)]">
            <div className="flex min-w-0 flex-col gap-12">
              {!data.enabled ? <p role="status" className="m-0 border-y border-border py-4 text-text-primary">{EMPTY_COPY.cyclesOff} Past reports stay readable.</p> : null}
              {data.current ? <CurrentCycle workspaceId={workspaceId} cycle={data.current} timeZone={data.timeZone} /> : null}
              <Upcoming workspaceId={workspaceId} cycles={data.upcoming} timeZone={data.timeZone} menu={menu} />
              <Past workspaceId={workspaceId} cycles={data.past} timeZone={data.timeZone} menu={menu} />
              {notice}
            </div>
            <div className="min-w-0"><Trend workspaceId={workspaceId} timeZone={data.timeZone} /></div>
          </div>}
    </div>
  </div>;
}
