"use client";

import { useId } from "react";

import type { CycleReport as CycleReportData } from "@repo/validators/cycle";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { UserAvatar } from "@/components/common/UserAvatar";
import { TableFrame, tableClasses } from "@/components/ui/Canopy";
import { EMPTY_COPY } from "@/lib/work/labels";
import { trpc } from "@/lib/trpc/api-client";

import { BurnUpChart } from "./BurnUpChart";
import { percentLabel } from "./cycleFormat";
import { Stat, ThroughputPanel } from "./ThroughputPanel";

// A cycle's report (work FRD, F11, FR-43, FR-44): task totals, the burn-up
// with its table, decision throughput and per-person numbers. A completed
// cycle's report is frozen on the server; an open one is live: task.changed
// and cycle.changed refetch cycle.report in every tab (lib/live/rules.ts).

export function CycleReportView({ workspaceId, report }: { workspaceId: string; report: CycleReportData }) {
  const ids = { totals: useId(), burn: useId(), throughput: useId(), people: useId() };
  const { tasks } = report;
  return <div className="flex min-w-0 flex-col gap-6">
    {report.cycle.completed ? <p className="m-0 text-[0.8125rem] text-text-muted">This report was frozen when the cycle completed. Later changes to its tasks don&rsquo;t change it.</p> : null}
    <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-6">
        <section aria-labelledby={ids.totals} className="rounded-2xl border border-border-subtle bg-surface p-5 shadow-card sm:p-6">
          <h2 id={ids.totals} className="type-canopy-label m-0">Tasks</h2>
          <dl className="m-0 mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6 xl:grid-cols-3 2xl:grid-cols-6">
            <Stat label="Scope at start" value={tasks.scopeAtStart} />
            <Stat label="Added" value={tasks.added} />
            <Stat label="Completed" value={tasks.completed} />
            <Stat label="Canceled" value={tasks.canceled} />
            <Stat label="Carried over" value={tasks.carriedOver} />
            <Stat label="Completion" value={percentLabel(tasks.completion)} />
          </dl>
        </section>
        <section aria-labelledby={ids.burn} className="rounded-2xl border border-border-subtle bg-surface p-5 shadow-card sm:p-6">
          <h2 id={ids.burn} className="sr-only">Progress</h2>
          {report.notEnoughData
            ? <>
              <h3 className="m-0 font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">Burn-up</h3>
              <p className="m-0 mt-3 text-sm text-text-secondary">{EMPTY_COPY.reportNotEnough}</p>
            </>
            : <BurnUpChart points={report.burnUp} />}
        </section>
      </div>
      <ThroughputPanel workspaceId={workspaceId} throughput={report.throughput} titleId={ids.throughput} />
    </div>
    <section aria-labelledby={ids.people} className="rounded-2xl border border-border-subtle bg-surface shadow-card">
      <h2 id={ids.people} className="type-canopy-label m-0 px-5 pt-5 sm:px-6">People</h2>
      {report.people.length
        ? <div className="mt-2"><TableFrame label="Tasks per person">
          <table className={tableClasses.table}>
            <thead><tr>
              <th scope="col" className={`${tableClasses.th} sm:pl-6`}>Person</th>
              <th scope="col" className={`${tableClasses.th} text-right`}>Assigned</th>
              <th scope="col" className={`${tableClasses.th} text-right sm:pr-6`}>Completed</th>
            </tr></thead>
            <tbody>{report.people.map((person) => <tr key={person.member?.id ?? `none-${person.label}`} className={tableClasses.row}>
              <th scope="row" className={`${tableClasses.td} text-left font-normal sm:pl-6`}>
                <span className="flex min-w-0 items-center gap-2.5">
                  <UserAvatar name={person.member ? person.label : null} photo={person.member?.avatarKey} className="size-6 text-[10px]" />
                  <span className="truncate">{person.label}</span>
                </span>
              </th>
              <td className={`${tableClasses.td} text-right tabular-nums`}>{person.assigned}</td>
              <td className={`${tableClasses.td} text-right tabular-nums sm:pr-6`}>{person.completed}</td>
            </tr>)}</tbody>
          </table>
        </TableFrame></div>
        : <p className="m-0 px-5 pb-5 pt-2 text-[0.8125rem] text-text-muted sm:px-6">No tasks in this cycle yet.</p>}
    </section>
  </div>;
}

export function CycleReport({ workspaceId, number }: { workspaceId: string; number: number }) {
  const report = trpc.cycle.report.useQuery({ workspaceId, number }, { staleTime: 15_000, retry: false });
  if (report.data) return <CycleReportView workspaceId={workspaceId} report={report.data} />;
  if (!report.error) return <LoadingState label="Loading the report…" />;
  if (report.error.data?.code === "NOT_FOUND") return <EmptyState title="Cycle not found" description={report.error.message} />;
  return <ErrorState title="Could not load the report" description="Please try again in a moment." onRetry={() => void report.refetch()} retrying={report.isFetching} />;
}
