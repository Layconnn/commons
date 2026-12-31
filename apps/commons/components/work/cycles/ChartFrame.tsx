"use client";

import { useState, type ReactNode } from "react";

import { SegmentedControl } from "@/components/ui/SegmentedControl";

// A chart with its table alternative (work FRD, F11.2, FR-43, FR-45; NFR-5):
// "Chart" or "Table", the same numbers either way. The chart is an image
// with a one-sentence summary for assistive technology; the table is the
// full data.
type Mode = "chart" | "table";

export function ChartFrame({ title, titleId, summary, legend, chart, table }: {
  title: string;
  titleId: string;
  summary: string;
  legend?: ReactNode;
  chart: ReactNode;
  table: ReactNode;
}) {
  const [mode, setMode] = useState<Mode>("chart");
  return <section aria-labelledby={titleId} className="min-w-0">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 id={titleId} className="m-0 font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">{title}</h3>
      <SegmentedControl<Mode> label={`${title}: show as`} value={mode} onChange={setMode} options={[{ value: "chart", label: "Chart" }, { value: "table", label: "Table" }]} />
    </div>
    {mode === "chart"
      ? <figure className="m-0 mt-3">
        <div role="img" aria-label={summary} className="min-w-0">{chart}</div>
        {legend ? <figcaption className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-secondary">{legend}</figcaption> : null}
      </figure>
      : <div className="mt-3">{table}</div>}
  </section>;
}

export function LegendItem({ color, label, dashed = false }: { color: string; label: string; dashed?: boolean }) {
  return <span className="inline-flex items-center gap-1.5">
    <svg aria-hidden="true" width="18" height="8" viewBox="0 0 18 8"><line x1="1" y1="4" x2="17" y2="4" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeDasharray={dashed ? "3 3" : undefined} /></svg>
    {label}
  </span>;
}
