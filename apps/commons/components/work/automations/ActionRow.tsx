"use client";

import { ArrowDown, ArrowUp, X } from "lucide-react";

import { TASK_PRIORITIES, TASK_STATUSES, type TaskPriorityValue, type TaskStatusValue } from "@repo/validators/task";
import { PR_TRIGGERS, RULE_MESSAGE_MAX, triggerSubject, type RuleAction, type RuleActionType, type RuleTrigger } from "@repo/validators/automation";
import { fieldClasses } from "@/components/work/projects/projectUI";
import { PRIORITY_LABELS, STATUS_LABELS } from "@/lib/work/labels";
import { placeholdersFor } from "@/lib/work/rule-message";

import { iconButtonClasses } from "./ConditionRow";
import { ACTION_LABELS, actionTypesFor, defaultAction, type BuilderOptions } from "./ruleDraft";

// One "then" of a rule (work FRD, F15.2, FR-65): what to do and its value,
// in order (up and down move it). Only the actions that apply to the
// trigger can be chosen; texts take the trigger's placeholders.
export type ActionRowProps = {
  id: string;
  index: number;
  count: number;
  action: RuleAction;
  trigger: RuleTrigger;
  options: BuilderOptions;
  error?: string;
  onChange: (action: RuleAction) => void;
  onRemove: () => void;
  onMove: (delta: -1 | 1) => void;
};

export function ActionRow({ id, index, count, action, trigger, options, error, onChange, onRemove, onMove }: ActionRowProps) {
  const n = index + 1;
  const base = `${id}-action-${index}`;
  const describedBy = [error ? `${base}-error` : null, `${base}-placeholders`].filter(Boolean).join(" ");
  const control = { "aria-invalid": error ? true : undefined, "aria-describedby": error ? `${base}-error` : undefined };
  const subject = triggerSubject(trigger);
  const isPr = (PR_TRIGGERS as readonly string[]).includes(trigger);
  const placeholders = placeholdersFor(trigger).map((name) => `{${name}}`).join(", ");

  const memberSelect = (label: string, value: string, onPick: (userId: string) => void) => <select aria-label={label} value={value} onChange={(event) => onPick(event.target.value)} className={fieldClasses} {...control}>
    <option value="">Choose a member</option>
    {value && !options.members.some((member) => member.id === value) ? <option value={value}>A former member</option> : null}
    {options.members.map((member) => <option key={member.id} value={member.id}>{member.label}</option>)}
  </select>;

  const text = (label: string, value: string, onText: (value: string) => void, max: number) => <div className="flex min-w-0 flex-1 flex-col gap-1">
    <textarea aria-label={label} value={value} onChange={(event) => onText(event.target.value)} rows={2} maxLength={max} className={`${fieldClasses} py-2 leading-5`} aria-invalid={error ? true : undefined} aria-describedby={describedBy} />
    <span id={`${base}-placeholders`} className="text-[0.6875rem] text-text-muted">Placeholders: {placeholders}</span>
  </div>;

  const value = (() => {
    switch (action.type) {
      case "setStatus":
        return <select aria-label={`Action ${n} status`} value={action.value} onChange={(event) => onChange({ ...action, value: event.target.value as TaskStatusValue })} className={fieldClasses}>
          {TASK_STATUSES.map((status) => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}
        </select>;
      case "setPriority":
        return <select aria-label={`Action ${n} priority`} value={action.value} onChange={(event) => onChange({ ...action, value: event.target.value as TaskPriorityValue })} className={fieldClasses}>
          {TASK_PRIORITIES.map((priority) => <option key={priority} value={priority}>{PRIORITY_LABELS[priority]}</option>)}
        </select>;
      case "assign": {
        const kind = action.to.kind;
        return <>
          <select aria-label={`Action ${n} assignee`} value={kind} onChange={(event) => {
            const next = event.target.value;
            onChange({ ...action, to: next === "member" ? { kind: "member", userId: options.members[0]?.id ?? "" } : { kind: next as "decisionOwner" | "prAuthor" | "nobody" } });
          }} className={`${fieldClasses} sm:w-56`} {...control}>
            <option value="member">A member</option>
            <option value="decisionOwner">The decision&apos;s owner</option>
            {isPr || kind === "prAuthor" ? <option value="prAuthor">The pull request&apos;s author</option> : null}
            <option value="nobody">No one</option>
          </select>
          {action.to.kind === "member" ? memberSelect(`Action ${n} member`, action.to.userId, (userId) => onChange({ ...action, to: { kind: "member", userId } })) : null}
        </>;
      }
      case "moveToProject":
        return <select aria-label={`Action ${n} project`} value={action.projectId ?? ""} onChange={(event) => onChange({ ...action, projectId: event.target.value || null })} className={fieldClasses} {...control}>
          <option value="">No project (take it out)</option>
          {action.projectId && !options.projects.some((project) => project.id === action.projectId) ? <option value={action.projectId}>A deleted project</option> : null}
          {options.projects.map((project) => <option key={project.id} value={project.id}>{project.label}</option>)}
        </select>;
      case "addToCycle":
        return <select aria-label={`Action ${n} cycle`} value={action.which} onChange={(event) => onChange({ ...action, which: event.target.value as "current" | "next" })} className={fieldClasses}>
          <option value="current">The current cycle</option>
          <option value="next">The next cycle</option>
        </select>;
      case "createFollowUpTasks":
        return <p className="m-0 self-center text-xs leading-5 text-text-muted">Every follow-up line becomes an unassigned task. Running again creates nothing new.</p>;
      case "notify": {
        const kind = action.who.kind;
        return <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
            <select aria-label={`Action ${n} recipient`} value={kind} onChange={(event) => {
              const next = event.target.value;
              onChange({ ...action, who: next === "member" ? { kind: "member", userId: options.members[0]?.id ?? "" } : { kind: next as "assignee" | "decisionOwner" | "projectLead" } });
            }} className={`${fieldClasses} sm:w-56`} {...control}>
              {subject === "task" ? <option value="assignee">The assignee</option> : null}
              {subject !== "cycle" ? <option value="decisionOwner">The decision&apos;s owner</option> : null}
              {subject === "task" ? <option value="projectLead">The project lead</option> : null}
              <option value="member">A member</option>
            </select>
            {action.who.kind === "member" ? memberSelect(`Action ${n} member`, action.who.userId, (userId) => onChange({ ...action, who: { kind: "member", userId } })) : null}
          </div>
          {text(`Action ${n} message`, action.message, (message) => onChange({ ...action, message }), RULE_MESSAGE_MAX)}
        </div>;
      }
      case "postInChannel":
        return <div className="flex min-w-0 flex-1 flex-col gap-2">
          <select aria-label={`Action ${n} channel`} value={action.conversationId} onChange={(event) => onChange({ ...action, conversationId: event.target.value })} className={fieldClasses} {...control}>
            <option value="">Choose a public channel</option>
            {action.conversationId && !options.channels.some((channel) => channel.id === action.conversationId) ? <option value={action.conversationId}>An archived or deleted channel</option> : null}
            {options.channels.map((channel) => <option key={channel.id} value={channel.id}>#{channel.label}</option>)}
          </select>
          {text(`Action ${n} message`, action.message, (message) => onChange({ ...action, message }), RULE_MESSAGE_MAX)}
        </div>;
      case "comment":
        return text(`Action ${n} comment`, action.body, (body) => onChange({ ...action, body }), 4000);
    }
  })();

  return <li className="flex min-w-0 flex-col gap-1">
    <div className="flex min-w-0 flex-col gap-2 rounded-[10px] border border-border-subtle bg-surface-subtle p-2 sm:flex-row sm:items-start">
      <span aria-hidden="true" className="hidden h-9 w-5 shrink-0 place-items-center font-mono text-xs text-text-muted sm:grid">{n}</span>
      <select aria-label={`Action ${n}`} value={action.type} onChange={(event) => onChange(defaultAction(event.target.value as RuleActionType, trigger, options))} className={`${fieldClasses} sm:w-52`}>
        {actionTypesFor(trigger).map((type) => <option key={type} value={type}>{ACTION_LABELS[type]}</option>)}
      </select>
      <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row">{value}</div>
      <div className="flex shrink-0 items-center justify-end gap-0.5">
        <button type="button" onClick={() => onMove(-1)} disabled={index === 0} aria-label={`Move action ${n} up`} className={iconButtonClasses}><ArrowUp size={15} aria-hidden="true" /></button>
        <button type="button" onClick={() => onMove(1)} disabled={index === count - 1} aria-label={`Move action ${n} down`} className={iconButtonClasses}><ArrowDown size={15} aria-hidden="true" /></button>
        <button type="button" onClick={onRemove} disabled={count === 1} aria-label={`Remove action ${n}`} className={iconButtonClasses}><X size={15} aria-hidden="true" /></button>
      </div>
    </div>
    {error ? <p id={`${base}-error`} className="m-0 pl-1 text-xs text-danger">{error}</p> : null}
  </li>;
}
