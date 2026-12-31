"use client";

import { X } from "lucide-react";

import { DECISION_TYPE_LABELS, DECISION_TYPES } from "@repo/validators/decision-templates";
import { TASK_PRIORITIES, TASK_STATUSES, type TaskPriorityValue, type TaskStatusValue } from "@repo/validators/task";
import type { RuleCondition, RuleConditionType, RuleTrigger } from "@repo/validators/automation";
import { fieldClasses } from "@/components/work/projects/projectUI";
import { PRIORITY_LABELS, STATUS_LABELS } from "@/lib/work/labels";

import { CONDITION_LABELS, conditionTypesFor, defaultCondition, type BuilderOptions } from "./ruleDraft";

// One "if" of a rule (work FRD, F15.2, FR-64): what to check, how, and the
// value. Only the conditions that apply to the trigger can be chosen.
export type ConditionRowProps = {
  id: string;
  index: number;
  condition: RuleCondition;
  trigger: RuleTrigger;
  options: BuilderOptions;
  error?: string;
  onChange: (condition: RuleCondition) => void;
  onRemove: () => void;
};

type RowType = Exclude<RuleConditionType, "statusChange">;

export const iconButtonClasses = "grid size-9 shrink-0 place-items-center rounded-[9px] text-text-muted transition-colors hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:pointer-events-none disabled:opacity-40";

export function ConditionRow({ id, index, condition, trigger, options, error, onChange, onRemove }: ConditionRowProps) {
  const n = index + 1;
  const base = `${id}-condition-${index}`;
  const invalid = error ? true : undefined;
  const describedBy = error ? `${base}-error` : undefined;
  const control = { "aria-invalid": invalid, "aria-describedby": describedBy };
  const types = conditionTypesFor(trigger);

  const value = (() => {
    switch (condition.type) {
      case "project":
        return <>
          <select aria-label={`Condition ${n} comparison`} value={condition.op} onChange={(event) => onChange({ ...condition, op: event.target.value as typeof condition.op })} className={`${fieldClasses} sm:w-32`} {...control}>
            <option value="is">is</option>
            <option value="isNot">is not</option>
            <option value="isEmpty">is empty</option>
          </select>
          {condition.op !== "isEmpty" ? <select aria-label={`Condition ${n} project`} value={condition.projectId ?? ""} onChange={(event) => onChange({ ...condition, projectId: event.target.value || undefined })} className={fieldClasses} {...control}>
            <option value="">Choose a project</option>
            {condition.projectId && !options.projects.some((project) => project.id === condition.projectId) ? <option value={condition.projectId}>A deleted project</option> : null}
            {options.projects.map((project) => <option key={project.id} value={project.id}>{project.label}</option>)}
          </select> : null}
        </>;
      case "priority":
        return <>
          <select aria-label={`Condition ${n} comparison`} value={condition.op} onChange={(event) => onChange({ ...condition, op: event.target.value as typeof condition.op })} className={`${fieldClasses} sm:w-32`}>
            <option value="is">is</option>
            <option value="isNot">is not</option>
          </select>
          <select aria-label={`Condition ${n} priority`} value={condition.value} onChange={(event) => onChange({ ...condition, value: event.target.value as TaskPriorityValue })} className={fieldClasses}>
            {TASK_PRIORITIES.map((priority) => <option key={priority} value={priority}>{PRIORITY_LABELS[priority]}</option>)}
          </select>
        </>;
      case "assignee":
        return <>
          <select aria-label={`Condition ${n} comparison`} value={condition.op} onChange={(event) => onChange(event.target.value === "isEmpty" ? { type: "assignee", op: "isEmpty" } : { type: "assignee", op: "is", userId: condition.userId ?? options.members[0]?.id })} className={`${fieldClasses} sm:w-32`} {...control}>
            <option value="is">is</option>
            <option value="isEmpty">is empty</option>
          </select>
          {condition.op === "is" ? <select aria-label={`Condition ${n} member`} value={condition.userId ?? ""} onChange={(event) => onChange({ ...condition, userId: event.target.value || undefined })} className={fieldClasses} {...control}>
            <option value="">Choose a member</option>
            {condition.userId && !options.members.some((member) => member.id === condition.userId) ? <option value={condition.userId}>A former member</option> : null}
            {options.members.map((member) => <option key={member.id} value={member.id}>{member.label}</option>)}
          </select> : null}
        </>;
      case "status":
        return <>
          <select aria-label={`Condition ${n} comparison`} value={condition.op} onChange={(event) => onChange({ ...condition, op: event.target.value as typeof condition.op })} className={`${fieldClasses} sm:w-32`}>
            <option value="is">is</option>
            <option value="isNot">is not</option>
          </select>
          <select aria-label={`Condition ${n} status`} value={condition.value} onChange={(event) => onChange({ ...condition, value: event.target.value as TaskStatusValue })} className={fieldClasses}>
            {TASK_STATUSES.map((status) => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}
          </select>
        </>;
      case "hasDecision":
        return <select aria-label={`Condition ${n} value`} value={condition.value ? "yes" : "no"} onChange={(event) => onChange({ ...condition, value: event.target.value === "yes" })} className={fieldClasses}>
          <option value="yes">serves a decision</option>
          <option value="no">serves no decision</option>
        </select>;
      case "decisionType":
        return <select aria-label={`Condition ${n} decision type`} value={condition.value} onChange={(event) => onChange({ ...condition, value: event.target.value as typeof condition.value })} className={fieldClasses}>
          {DECISION_TYPES.map((type) => <option key={type} value={type}>{DECISION_TYPE_LABELS[type]}</option>)}
        </select>;
      case "prCloses":
        return <p className="m-0 self-center text-xs leading-5 text-text-muted">The pull request says it closes the task (&quot;Closes COM-42&quot;).</p>;
      case "repository":
        return <input aria-label={`Condition ${n} repository`} value={condition.repo} onChange={(event) => onChange({ ...condition, repo: event.target.value })} placeholder="owner/name" autoCapitalize="off" spellCheck={false} className={fieldClasses} {...control} />;
      case "createdBy":
        return <select aria-label={`Condition ${n} value`} value={condition.value} onChange={(event) => onChange({ ...condition, value: event.target.value as "rule" | "person" })} className={fieldClasses}>
          <option value="person">a person</option>
          <option value="rule">a rule</option>
        </select>;
      case "statusChange":
        return null;
    }
  })();

  return <li className="flex min-w-0 flex-col gap-1">
    <div className="flex min-w-0 flex-col gap-2 rounded-[10px] border border-border-subtle bg-surface-subtle p-2 sm:flex-row sm:items-center">
      <select
        aria-label={`Condition ${n}`}
        value={condition.type}
        onChange={(event) => onChange(defaultCondition(event.target.value as RowType, options))}
        className={`${fieldClasses} sm:w-52`}
      >
        {types.map((type) => <option key={type} value={type}>{CONDITION_LABELS[type]}</option>)}
      </select>
      <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row">{value}</div>
      <button type="button" onClick={onRemove} aria-label={`Remove condition ${n}`} className={`${iconButtonClasses} self-end sm:self-auto`}>
        <X size={15} aria-hidden="true" />
      </button>
    </div>
    {error ? <p id={describedBy} className="m-0 pl-1 text-xs text-danger">{error}</p> : null}
  </li>;
}
