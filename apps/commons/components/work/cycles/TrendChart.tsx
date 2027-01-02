"use client";

import { useId } from "react";

import type { CycleTrendPoint } from "@repo/validators/cycle";
import { TableFrame, tableClasses } from "@/components/ui/Canopy";

import { ChartFrame } from "./ChartFrame";
import { cycleDates, cycleName } from "./cycleFormat";

// The trend of the last six completed cycles (work FRD, F10.2, FR-45):
// decisions delivered and tasks completed, as two rows of bars with their
// own scales (the counts differ by an order of magnitude, and one shared
// axis would flatten the decisions), with a table alternative.

const COLORS = { decisions: "var(--brand-action)", tasks: "var(--text-muted)" } as const;

export function trendSummary(points: CycleTrendPoint[]): string {
  if (!points.length) return "No completed cycles yet.";
  const decisions = points.reduce((sum, point) => sum + point.decisionsDelivered, 0);
  const tasks = points.reduce((sum, point) => sum + point.tasksCompleted, 0);
  return `Last ${points.length} completed ${points.length === 1 ? "cycle" : "cycles"}: ${decisions} decisions delivered and ${tasks} tasks completed in total.`;
}

function Bars({ points, value, color, label }: { points: CycleTrendPoint[]; value: (point: CycleTrendPoint) => number; color: string; label: string }) {
  const max = Math.max(1, ...points.map(value));
  return <div>
    <p className="m-0 mb-1.5 text-xs text-text-secondary">{label}</p>
    <div className="grid h-24 items-end gap-2" style={{ gridTemplateColumns: `repeat(${points.length}, minmax(0, 1fr))` }}>
      {points.map((point) => <div key={point.number} className="flex h-full min-w-0 flex-col items-center justify-end gap-1">
        <span className="text-xs tabular-nums text-text-secondary">{value(point)}</span>
        <span className="canopy-grow block w-full max-w-10 rounded-sm" style={{ height: `${Math.max(3, (value(point) / max) * 72)}px`, background: color }} />
      </div>)}
    </div>
  </div>;
}

export function TrendChart({ points, timeZone }: { points: CycleTrendPoint[]; timeZone?: string | null }) {
  const titleId = useId();
  const chart = <div className="flex flex-col gap-4">
    <Bars points={points} value={(point) => point.decisionsDelivered} color={COLORS.decisions} label="Decisions delivered" />
    <Bars points={points} value={(point) => point.tasksCompleted} color={COLORS.tasks} label="Tasks completed" />
    <div className="grid gap-2 border-t border-border-subtle pt-1.5" style={{ gridTemplateColumns: `repeat(${points.length}, minmax(0, 1fr))` }}>
      {points.map((point) => <span key={point.number} className="truncate text-center text-xs text-text-muted">{point.number}</span>)}
    </div>
  </div>;
  const table = <TableFrame label="Trend of completed cycles">
    <table className={`${tableClasses.table} whitespace-nowrap`}>
      <thead><tr>
        <th scope="col" className={tableClasses.th}>Cycle</th>
        <th scope="col" className={`${tableClasses.th} text-right`}>Decisions delivered</th>
        <th scope="col" className={`${tableClasses.th} text-right`}>Tasks completed</th>
      </tr></thead>
      <tbody>{points.map((point) => <tr key={point.number} className={tableClasses.row}>
        <th scope="row" className={`${tableClasses.td} text-left font-normal`}>{cycleName(point.number)} <span className="text-text-muted">· {cycleDates(point.startsAt, point.endsAt, timeZone)}</span></th>
        <td className={`${tableClasses.td} text-right tabular-nums`}>{point.decisionsDelivered}</td>
        <td className={`${tableClasses.td} text-right tabular-nums`}>{point.tasksCompleted}</td>
      </tr>)}</tbody>
    </table>
  </TableFrame>;
  return <ChartFrame title="Trend" titleId={titleId} summary={trendSummary(points)} chart={chart} table={table} />;
}
