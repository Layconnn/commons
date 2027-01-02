"use client";

import { Gauge } from "lucide-react";

import { TASK_ESTIMATES, type TaskEstimate } from "@repo/validators/task";

import { ListboxMenu } from "./ListboxMenu";

// A task's estimate in points (work FRD, FR-3): none, 1, 2, 3, 5 or 8.
const NONE = "none";
type Value = string;
const OPTIONS: { value: Value; label: string }[] = [
  { value: NONE, label: "No estimate" },
  ...TASK_ESTIMATES.map((points) => ({ value: String(points), label: `${points} ${points === 1 ? "point" : "points"}` })),
];

export const estimateLabel = (estimate: number | null) => (estimate ? `${estimate} ${estimate === 1 ? "point" : "points"}` : "No estimate");

export function EstimateMenu({ estimate, onChange, disabled, label = "Estimate", variant = "chip" }: {
  estimate: number | null;
  onChange: (estimate: TaskEstimate | null) => void;
  disabled?: boolean;
  label?: string;
  variant?: "chip" | "field" | "ghost";
}) {
  return <ListboxMenu<Value>
    label={`${label}: ${estimateLabel(estimate)}`}
    value={estimate ? String(estimate) : NONE}
    options={OPTIONS}
    onChange={(next) => onChange(next === NONE ? null : Number(next) as TaskEstimate)}
    disabled={disabled}
    variant={variant}
    trigger={<><Gauge size={14} aria-hidden="true" className="shrink-0 text-text-muted" /><span className="truncate">{estimateLabel(estimate)}</span></>}
  />;
}
