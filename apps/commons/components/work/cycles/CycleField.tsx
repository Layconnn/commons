"use client";

import Link from "next/link";
import { useId } from "react";

import type { CycleListItem } from "@repo/validators/cycle";
import { trpc } from "@/lib/trpc/api-client";

import { cycleDates, cycleName } from "./cycleFormat";
import { cycleError, useCycleList } from "./useCycles";

// A task's cycle in the rail and form (work FRD, F10.4, FR-40): Current, Next
// or any upcoming cycle; never a completed one (the server refuses it too).
// Planning into a running cycle counts as "added" in its report. Live:
// cycle.changed refreshes the choices and task.changed the task in other tabs.

export type CycleSelectProps = {
  workspaceId: string;
  value: string | null;
  onChange: (cycleId: string | null) => void;
  disabled?: boolean;
  id?: string;
  className?: string;
};

type Option = { id: string; label: string; disabled?: boolean };

export function cycleOptions(list: { current: CycleListItem | null; upcoming: CycleListItem[]; past: CycleListItem[]; timeZone: string | null }, value: string | null): Option[] {
  const options: Option[] = [];
  const dates = (cycle: CycleListItem) => cycleDates(cycle.startsAt, cycle.endsAt, list.timeZone);
  if (list.current) options.push({ id: list.current.id, label: `Current · ${cycleName(list.current.number)} (${dates(list.current)})` });
  list.upcoming.forEach((cycle, index) => {
    options.push({ id: cycle.id, label: `${index === 0 ? "Next · " : ""}${cycleName(cycle.number)} (${dates(cycle)})` });
  });
  // A task still in a completed cycle shows it, but it cannot be chosen again.
  if (value && !options.some((option) => option.id === value)) {
    const past = list.past.find((cycle) => cycle.id === value);
    options.push({ id: value, label: past ? `${cycleName(past.number)} (completed)` : "A completed cycle", disabled: true });
  }
  return options;
}

const selectClasses = "min-h-9 w-full rounded-[9px] border border-control-border bg-surface px-2.5 text-[0.8125rem] text-text-primary disabled:opacity-60";

export function CycleSelect({ workspaceId, value, onChange, disabled, id, className = "" }: CycleSelectProps) {
  const list = useCycleList(workspaceId);
  if (!list.data) return null;
  const options = cycleOptions(list.data, value);
  return <select id={id} value={value ?? ""} disabled={disabled} onChange={(event) => onChange(event.target.value || null)} className={`${selectClasses} ${className}`}>
    <option value="">No cycle</option>
    {options.map((option) => <option key={option.id} value={option.id} disabled={option.disabled}>{option.label}</option>)}
  </select>;
}

export type CycleFieldProps = { workspaceId: string; taskId: string; cycleId: string | null };

export function CycleField({ workspaceId, taskId, cycleId }: CycleFieldProps) {
  const fieldId = useId();
  const list = useCycleList(workspaceId);
  const utils = trpc.useUtils();
  const update = trpc.task.update.useMutation({
    onSuccess: () => {
      void utils.task.get.invalidate();
      void utils.cycle.invalidate();
    },
  });
  if (!list.data) return null;
  // Cycles off and none planned: nothing to show.
  if (!list.data.enabled && !cycleId) return null;
  const all = [list.data.current, ...list.data.upcoming, ...list.data.past].filter((cycle): cycle is CycleListItem => Boolean(cycle));
  const chosen = cycleId ? all.find((cycle) => cycle.id === cycleId) : undefined;
  const error = update.error?.data?.code === "SERVICE_UNAVAILABLE" ? "Tasks aren't available yet." : cycleError(update.error, "Could not change the cycle. Please try again.");
  return <div className="min-w-0">
    <div className="flex items-center justify-between gap-2">
      <label htmlFor={fieldId} className="font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">Cycle</label>
      {chosen ? <Link href={`/workspace/${workspaceId}/cycles/${chosen.number}`} className="text-xs text-brand-link underline-offset-4 hover:underline">Open {cycleName(chosen.number)}</Link> : null}
    </div>
    <div className="mt-1">
      {list.data.enabled || cycleId
        ? <CycleSelect id={fieldId} workspaceId={workspaceId} value={cycleId} disabled={update.isPending || !list.data.enabled}
          onChange={(next) => update.mutate({ workspaceId, taskId, cycleId: next })} />
        : null}
    </div>
    {error ? <p role="alert" className="m-0 mt-1.5 text-xs text-danger">{error}</p> : null}
  </div>;
}
