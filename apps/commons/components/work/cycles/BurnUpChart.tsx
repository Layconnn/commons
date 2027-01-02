"use client";

import { useId } from "react";

import type { BurnUpPoint } from "@repo/validators/cycle";
import { TableFrame, tableClasses } from "@/components/ui/Canopy";

import { ChartFrame, LegendItem } from "./ChartFrame";

// The burn-up chart (work FRD, F11.2, FR-43): scope and done per day from the
// cycle's snapshots, started as a quieter line, with the same numbers as a
// table. Pure SVG, scaled to its container; colors come from the theme, so
// it reads in light and dark.

const WIDTH = 640;
const HEIGHT = 200;
const PAD = { top: 12, right: 4, bottom: 6, left: 0 };

export const BURN_UP_COLORS = { scope: "var(--text-muted)", started: "var(--info)", done: "var(--brand-action)" } as const;

export function dayLabel(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }).format(date);
}

export function burnUpSummary(points: BurnUpPoint[]): string {
  if (!points.length) return "No days recorded yet.";
  const last = points[points.length - 1]!;
  return `Burn-up over ${points.length} ${points.length === 1 ? "day" : "days"}: ${last.done} of ${last.scope} tasks done on ${dayLabel(last.day)}, ${last.started} in progress.`;
}

export function BurnUpChart({ points }: { points: BurnUpPoint[] }) {
  const titleId = useId();
  const max = Math.max(1, ...points.map((point) => point.scope));
  const innerWidth = WIDTH - PAD.left - PAD.right;
  const innerHeight = HEIGHT - PAD.top - PAD.bottom;
  const x = (index: number) => PAD.left + (points.length <= 1 ? innerWidth / 2 : (index / (points.length - 1)) * innerWidth);
  const y = (value: number) => PAD.top + innerHeight - (value / max) * innerHeight;
  const path = (key: keyof Omit<BurnUpPoint, "day">) => points.map((point, index) => `${index ? "L" : "M"}${x(index).toFixed(1)},${y(point[key]).toFixed(1)}`).join(" ");
  const ticks = [...new Set([0, Math.round(max / 2), max])];

  // The labels are text beside the drawing, not in it: the drawing is scaled to
  // its column, and on a phone its text would be half the size.
  const chart = <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 text-xs tabular-nums text-text-muted" aria-hidden="true">
    <div className="relative w-7">{ticks.map((tick) => <span key={tick} className="absolute right-0 -translate-y-1/2" style={{ top: `${(y(tick) / HEIGHT) * 100}%` }}>{tick}</span>)}</div>
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="h-auto w-full" focusable="false">
    {ticks.map((tick) => <line key={tick} x1={PAD.left} x2={WIDTH - PAD.right} y1={y(tick)} y2={y(tick)} stroke="var(--border-subtle)" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
    {points.length ? <>
      <path d={path("scope")} fill="none" stroke={BURN_UP_COLORS.scope} strokeWidth="2" strokeDasharray="5 4" strokeLinejoin="round" />
      <path d={path("started")} fill="none" stroke={BURN_UP_COLORS.started} strokeWidth="1.75" strokeLinejoin="round" opacity="0.85" />
      <path d={path("done")} fill="none" stroke={BURN_UP_COLORS.done} strokeWidth="2.75" strokeLinejoin="round" strokeLinecap="round" />
      {points.map((point, index) => <circle key={point.day} cx={x(index)} cy={y(point.done)} r="3" fill={BURN_UP_COLORS.done} />)}
    </> : null}
    </svg>
    {points.length ? <div className={`col-start-2 flex ${points.length > 1 ? "justify-between" : "justify-center"}`}>
      <span>{dayLabel(points[0]!.day)}</span>
      {points.length > 1 ? <span>{dayLabel(points[points.length - 1]!.day)}</span> : null}
    </div> : null}
  </div>;

  const table = <TableFrame label="Burn-up by day">
    <table className={`${tableClasses.table} whitespace-nowrap`}>
      <thead><tr>
        <th scope="col" className={tableClasses.th}>Day</th>
        <th scope="col" className={`${tableClasses.th} text-right`}>Scope</th>
        <th scope="col" className={`${tableClasses.th} text-right`}>Started</th>
        <th scope="col" className={`${tableClasses.th} text-right`}>Done</th>
      </tr></thead>
      <tbody>{points.map((point) => <tr key={point.day} className={tableClasses.row}>
        <th scope="row" className={`${tableClasses.td} text-left font-normal`}>{dayLabel(point.day)}</th>
        <td className={`${tableClasses.td} text-right tabular-nums`}>{point.scope}</td>
        <td className={`${tableClasses.td} text-right tabular-nums`}>{point.started}</td>
        <td className={`${tableClasses.td} text-right tabular-nums`}>{point.done}</td>
      </tr>)}</tbody>
    </table>
  </TableFrame>;

  return <ChartFrame
    title="Burn-up"
    titleId={titleId}
    summary={burnUpSummary(points)}
    chart={chart}
    table={table}
    legend={<><LegendItem color={BURN_UP_COLORS.scope} label="Scope" dashed /><LegendItem color={BURN_UP_COLORS.started} label="Started" /><LegendItem color={BURN_UP_COLORS.done} label="Done" /></>}
  />;
}
