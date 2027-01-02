"use client";

import { TASK_STATUSES, type TaskStatusValue } from "@repo/validators/task";
import type { RuleTrigger } from "@repo/validators/automation";
import { STATUS_LABELS, TRIGGER_LABELS } from "@/lib/work/labels";
import { fieldClasses } from "@/components/work/projects/projectUI";

import { TRIGGER_GROUPS } from "./ruleDraft";

// The "When" of a rule (work FRD, F15.2, FR-63): one trigger, grouped by what
// it is about. "A task's status changes" takes an optional from and to,
// stored as the rule's statusChange condition.
export type TriggerPickerProps = {
  id: string;
  trigger: RuleTrigger;
  from: TaskStatusValue | null;
  to: TaskStatusValue | null;
  onTrigger: (trigger: RuleTrigger) => void;
  onStatusChange: (from: TaskStatusValue | null, to: TaskStatusValue | null) => void;
  // A note under the picker, such as "Pull request triggers need GitHub".
  hint?: string | null;
};

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function TriggerPicker({ id, trigger, from, to, onTrigger, onStatusChange, hint }: TriggerPickerProps) {
  return <div className="flex min-w-0 flex-col gap-2">
    <label htmlFor={`${id}-trigger`} className="sr-only">Trigger</label>
    <select id={`${id}-trigger`} value={trigger} onChange={(event) => onTrigger(event.target.value as RuleTrigger)} className={fieldClasses} aria-describedby={hint ? `${id}-trigger-hint` : undefined}>
      {TRIGGER_GROUPS.map((group) => <optgroup key={group.label} label={group.label}>
        {group.triggers.map((value) => <option key={value} value={value}>{sentence(TRIGGER_LABELS[value])}</option>)}
      </optgroup>)}
    </select>
    {trigger === "TASK_STATUS_CHANGED" ? <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <div className="flex min-w-0 items-center gap-2">
        <label htmlFor={`${id}-from`} className="w-10 shrink-0 text-xs text-text-secondary">From</label>
        <select id={`${id}-from`} value={from ?? ""} onChange={(event) => onStatusChange((event.target.value || null) as TaskStatusValue | null, to)} className={fieldClasses}>
          <option value="">Any status</option>
          {TASK_STATUSES.map((value) => <option key={value} value={value}>{STATUS_LABELS[value]}</option>)}
        </select>
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <label htmlFor={`${id}-to`} className="w-10 shrink-0 text-xs text-text-secondary">To</label>
        <select id={`${id}-to`} value={to ?? ""} onChange={(event) => onStatusChange(from, (event.target.value || null) as TaskStatusValue | null)} className={fieldClasses}>
          <option value="">Any status</option>
          {TASK_STATUSES.map((value) => <option key={value} value={value}>{STATUS_LABELS[value]}</option>)}
        </select>
      </div>
    </div> : null}
    {hint ? <p id={`${id}-trigger-hint`} className="m-0 text-xs leading-5 text-text-muted">{hint}</p> : null}
  </div>;
}
