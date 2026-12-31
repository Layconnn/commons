"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useId, useState } from "react";

import type { CycleDetail, CycleState, CycleTaskItem } from "@repo/validators/cycle";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { UserAvatar } from "@/components/common/UserAvatar";
import { Board } from "@/components/work/board/Board";
import { buttonClasses } from "@/components/ui/Button";
import { StatusPill, TableFrame, tableClasses, type StatusTone } from "@/components/ui/Canopy";
import { PageIntro } from "@/components/ui/PageIntro";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { PRIORITY_LABELS, STATUS_LABELS } from "@/lib/work/labels";
import { trpc } from "@/lib/trpc/api-client";

import { CycleReport } from "./CycleReport";
import { cycleDates, cycleName, daysLeftLabel, startsInLabel } from "./cycleFormat";

// A cycle's page (work FRD, F10.3, F11): "Cycle 7 · 5 to 18 Jan · 6 days
// left", then its Tasks (list, or row 5's board filtered to the cycle) and
// its Report. The tab is kept in the address (?view=report). Live:
// task.changed and cycle.changed refetch cycle.get and cycle.report
// (lib/live/rules.ts).

type View = "tasks" | "report";
type TaskView = "list" | "board";

const STATE: Record<CycleState, { label: string; tone: StatusTone }> = {
  current: { label: "Current", tone: "decided" },
  upcoming: { label: "Upcoming", tone: "proposal" },
  completed: { label: "Completed", tone: "neutral" },
};

function TaskTable({ workspaceId, tasks }: { workspaceId: string; tasks: CycleTaskItem[] }) {
  return <div className="overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-card"><TableFrame label="Tasks in this cycle">
    <table className={tableClasses.table}>
      <thead><tr>
        <th scope="col" className={`${tableClasses.th} sm:pl-5`}>Task</th>
        <th scope="col" className={tableClasses.th}>Status</th>
        <th scope="col" className={`${tableClasses.th} hidden md:table-cell`}>Priority</th>
        <th scope="col" className={`${tableClasses.th} hidden lg:table-cell`}>Decision</th>
        <th scope="col" className={`${tableClasses.th} hidden sm:table-cell sm:pr-5`}>Assignee</th>
      </tr></thead>
      <tbody>{tasks.map((task) => <tr key={task.id} className={`${tableClasses.row} ${task.status === "CANCELED" ? "text-text-muted" : ""}`}>
        <th scope="row" className={`${tableClasses.td} min-w-[14rem] text-left font-normal sm:pl-5`}>
          <Link href={`/workspace/${workspaceId}/tasks/${encodeURIComponent(task.key)}`} className="group flex min-w-0 items-baseline gap-2">
            <span className="shrink-0 font-mono text-[11px] text-text-muted">{task.key}</span>
            <span className={`min-w-0 wrap-anywhere text-text-primary group-hover:text-brand-link group-hover:underline ${task.status === "CANCELED" ? "line-through" : ""}`}>{task.title}</span>
          </Link>
        </th>
        <td className={`${tableClasses.td} whitespace-nowrap text-text-secondary`}>{STATUS_LABELS[task.status]}</td>
        <td className={`${tableClasses.td} hidden whitespace-nowrap text-text-secondary md:table-cell`}>{PRIORITY_LABELS[task.priority]}</td>
        <td className={`${tableClasses.td} hidden max-w-[22rem] lg:table-cell`}>
          {task.decision
            ? <Link href={`/workspace/${workspaceId}/decisions/${task.decision.id}`} className="line-clamp-1 text-text-secondary underline-offset-4 hover:text-brand-link hover:underline">{task.decision.question}</Link>
            : <span className="text-text-muted">No decision</span>}
        </td>
        <td className={`${tableClasses.td} hidden sm:table-cell sm:pr-5`}>
          {task.assignee
            ? <span className="flex min-w-0 items-center gap-2"><UserAvatar name={task.assignee.label} photo={task.assignee.avatarKey} className="size-6 text-[10px]" /><span className="truncate">{task.assignee.label}</span></span>
            : <span className="text-text-muted">No one</span>}
        </td>
      </tr>)}</tbody>
    </table>
  </TableFrame></div>;
}

function CycleTasks({ workspaceId, cycle }: { workspaceId: string; cycle: CycleDetail }) {
  const [view, setView] = useState<TaskView>("list");
  const titleId = useId();
  return <section aria-labelledby={titleId} className="min-w-0">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 id={titleId} className="m-0 font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">Tasks · {cycle.tasks.length}</h2>
      <SegmentedControl<TaskView> label="Show tasks as" value={view} onChange={setView} options={[{ value: "list", label: "List" }, { value: "board", label: "Board" }]} />
    </div>
    {view === "board"
      ? <Board workspaceId={workspaceId} filters={{ cycle: cycle.id }} group="status" />
      : cycle.tasks.length
        ? <TaskTable workspaceId={workspaceId} tasks={cycle.tasks} />
        : <EmptyState title="No tasks in this cycle" description={cycle.state === "completed" ? "Nothing was planned into this cycle." : "Plan tasks into it from a task's Cycle field."} />}
  </section>;
}

function CycleLayout({ workspaceId, cycle }: { workspaceId: string; cycle: CycleDetail }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const view: View = params.get("view") === "report" ? "report" : "tasks";
  const setView = (next: View) => router.replace(next === "report" ? `${pathname}?view=report` : pathname, { scroll: false });
  const state = STATE[cycle.state];
  const timing = cycle.state === "current" ? daysLeftLabel(cycle.daysLeft) : cycle.state === "upcoming" ? startsInLabel(cycle.startsAt) : null;
  const base = `/workspace/${workspaceId}/cycles`;
  const arrow = buttonClasses({ variant: "secondary", size: "sm", className: "!px-2" });

  return <div className="w-full min-w-0 max-w-none pb-12">
    <PageIntro
      eyebrow={<Link href={base} className="font-sans normal-case tracking-normal text-brand-link hover:underline">Cycles</Link>}
      title={cycleName(cycle.number)}
      titleId="cycle-title"
      meta={<>
        <StatusPill tone={state.tone} className="!py-px text-[11px]">{state.label}</StatusPill>
        <span>{cycleDates(cycle.startsAt, cycle.endsAt, cycle.timeZone)}</span>
        {timing ? <><span aria-hidden="true">·</span><span>{timing}</span></> : null}
        <span aria-hidden="true">·</span>
        <span>{cycle.completed} of {cycle.scope} tasks done</span>
        {cycle.decisionsDelivered ? <><span aria-hidden="true">·</span><span>{cycle.decisionsDelivered === 1 ? "1 decision delivered" : `${cycle.decisionsDelivered} decisions delivered`}</span></> : null}
      </>}
      actions={<nav aria-label="Other cycles" className="flex items-center gap-1.5">
        {cycle.previous !== null
          ? <Link href={`${base}/${cycle.previous}`} className={arrow} aria-label={`Previous: ${cycleName(cycle.previous)}`}><ChevronLeft aria-hidden="true" className="size-4" /></Link>
          : null}
        {cycle.next !== null
          ? <Link href={`${base}/${cycle.next}`} className={arrow} aria-label={`Next: ${cycleName(cycle.next)}`}><ChevronRight aria-hidden="true" className="size-4" /></Link>
          : null}
      </nav>}
    />
    <div className="mt-5">
      <SegmentedControl<View> label="Cycle view" value={view} onChange={setView} options={[{ value: "tasks", label: "Tasks", count: cycle.tasks.length }, { value: "report", label: "Report" }]} />
    </div>
    <div className="mt-5 min-w-0">
      {view === "report" ? <CycleReport workspaceId={workspaceId} number={cycle.number} /> : <CycleTasks workspaceId={workspaceId} cycle={cycle} />}
    </div>
  </div>;
}

export function CyclePage({ workspaceId, number }: { workspaceId: string; number: number }) {
  const valid = Number.isInteger(number) && number > 0;
  const cycle = trpc.cycle.get.useQuery({ workspaceId, number }, { enabled: valid, staleTime: 15_000, retry: false });
  if (valid && cycle.data) return <CycleLayout workspaceId={workspaceId} cycle={cycle.data} />;
  const code = cycle.error?.data?.code;
  return <div className="w-full min-w-0 max-w-none py-6">
    {!valid || code === "NOT_FOUND" || code === "BAD_REQUEST"
      ? <EmptyState title="Cycle not found" description="It may never have existed, or cycles were turned off before it started." />
      : !cycle.error ? <LoadingState label="Loading cycle…" />
        : <ErrorState title="Could not load this cycle" description="Please try again in a moment." onRetry={() => void cycle.refetch()} retrying={cycle.isFetching} />}
  </div>;
}
