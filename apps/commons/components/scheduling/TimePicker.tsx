"use client";

import { useId, useMemo, useState } from "react";

import { formatFull, formatWhen, fromLocalInput, timeProblem, toLocalInput, type TimeBounds, type TimePreset } from "./times";

// Choosing a time (real time FRD, F11, F12): the presets, or Custom with a
// date and time in the viewer's zone. A radio group, so arrow keys move
// between choices and the custom field appears under its own option.

export type TimeChoice = { preset: string; custom: string };

const fieldClasses = "w-full min-w-0 rounded-[10px] border border-control-border bg-surface px-3 py-2 text-sm text-text-primary !outline-none focus-visible:border-focus-ring focus-visible:ring-2 focus-visible:ring-focus-ring/25 disabled:opacity-60";

// The chosen instant, and why it cannot be used (null when it can).
export function resolveChoice(choice: TimeChoice, presets: TimePreset[], timeZone: string, bounds: TimeBounds, now = new Date()): { at: Date | null; problem: string | null } {
  if (choice.preset !== "custom") {
    const preset = presets.find((item) => item.id === choice.preset);
    return { at: preset?.at ?? null, problem: preset ? null : "Pick a time." };
  }
  const at = fromLocalInput(choice.custom, timeZone);
  return { at, problem: timeProblem(at, now, bounds) };
}

export function useTimeChoice(makePresets: (now: Date, timeZone: string) => TimePreset[], timeZone: string, initial?: Date) {
  // Presets are computed once when the picker opens, so the labels and the
  // instants agree while it stays open.
  const [now] = useState(() => new Date());
  const presets = useMemo(() => makePresets(now, timeZone), [makePresets, now, timeZone]);
  const [choice, setChoice] = useState<TimeChoice>(() => ({
    preset: initial ? "custom" : presets[0]?.id ?? "custom",
    custom: toLocalInput(initial ?? new Date(now.getTime() + 60 * 60_000), timeZone),
  }));
  return { now, presets, choice, setChoice };
}

export function TimePicker({ legend, presets, choice, onChange, timeZone, bounds, now, disabled, showProblem }: {
  legend: string;
  presets: TimePreset[];
  choice: TimeChoice;
  onChange: (choice: TimeChoice) => void;
  timeZone: string;
  bounds: TimeBounds;
  now: Date;
  disabled?: boolean;
  // Shown after a submit attempt, so typing is not interrupted.
  showProblem?: boolean;
}) {
  const id = useId();
  const customId = `${id}-custom`;
  const problemId = `${id}-problem`;
  const { problem } = resolveChoice(choice, presets, timeZone, bounds);
  const min = toLocalInput(new Date(now.getTime() + bounds.minAheadMs), timeZone);
  const max = toLocalInput(new Date(now.getTime() + bounds.maxAheadMs), timeZone);
  const optionClasses = (selected: boolean) => `flex min-h-11 min-w-0 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 text-sm transition-colors duration-150 ease-out focus-within:outline-2 focus-within:outline-focus-ring ${selected ? "border-brand-link bg-callout text-text-primary" : "border-border-subtle bg-surface hover:bg-surface-hover"}`;
  return <fieldset className="min-w-0" disabled={disabled}>
    <legend className="mb-2 text-sm font-medium text-text-primary">{legend}</legend>
    <div className="grid min-w-0 gap-2 sm:grid-cols-2">
      {presets.map((preset) => {
        const selected = choice.preset === preset.id;
        return <label key={preset.id} className={optionClasses(selected)}>
          <input type="radio" name={`${id}-time`} value={preset.id} checked={selected} onChange={() => onChange({ ...choice, preset: preset.id })} className="size-4 shrink-0 accent-[var(--color-brand-action)]" />
          <span className="min-w-0 flex-1">
            <span className="block font-medium">{preset.label}</span>
            <span className="block truncate text-xs text-text-muted" title={formatFull(preset.at, timeZone)}>{formatWhen(preset.at, timeZone, now)}</span>
          </span>
        </label>;
      })}
      <label className={`${optionClasses(choice.preset === "custom")} sm:col-span-2`}>
        <input type="radio" name={`${id}-time`} value="custom" checked={choice.preset === "custom"} onChange={() => onChange({ ...choice, preset: "custom" })} className="size-4 shrink-0 accent-[var(--color-brand-action)]" />
        <span className="font-medium">Custom</span>
      </label>
    </div>
    {choice.preset === "custom" ? <div className="mt-3">
      <label htmlFor={customId} className="mb-1.5 block text-sm font-medium text-text-primary">Date and time</label>
      <input
        id={customId}
        type="datetime-local"
        value={choice.custom}
        min={min}
        max={max}
        onChange={(event) => onChange({ ...choice, custom: event.target.value })}
        aria-invalid={Boolean(showProblem && problem)}
        aria-describedby={`${id}-zone${showProblem && problem ? ` ${problemId}` : ""}`}
        className={fieldClasses}
      />
    </div> : null}
    <p id={`${id}-zone`} className="mt-2 text-xs text-text-muted">Times are in your time zone ({timeZone}).</p>
    {showProblem && problem ? <p id={problemId} role="alert" className="mt-1.5 text-sm text-danger">{problem}</p> : null}
  </fieldset>;
}
