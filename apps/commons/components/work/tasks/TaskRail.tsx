"use client";

import { ChevronDown, FileText, MessageSquare, Quote, Scale } from "lucide-react";
import Link from "next/link";
import { useId, useState, type ReactNode } from "react";

import type { TaskDetail, TaskSource, UpdateTaskInput } from "@repo/validators/task";
import { StatusPill } from "@/components/ui/Canopy";
import { taskError, useTaskActions } from "@/hooks/useTask";
import { CHIP_COPY, PRIORITY_LABELS, STATUS_LABELS } from "@/lib/work/labels";
import { isOpen } from "@/lib/work/statuses";

import { AssigneeMenu } from "./AssigneeMenu";
import { DecisionPicker } from "./DecisionPicker";
import { dueText, DueDateMenu } from "./DueDateMenu";
import { EstimateMenu } from "./EstimateMenu";
import { PriorityMenu } from "./PriorityMenu";
import { StatusMenu } from "./StatusMenu";

// A task's details rail (work FRD, F3.1, FR-3, FR-17): status, priority,
// assignee, due date, estimate, the decision it serves, who created it and
// where it came from. Each field changes on its own and the task page, lists
// and the other people looking at it follow (task.changed). On phones the
// rail sits above the description folded to one line of facts.

// Each group is a div holding only its dt and dd, as a dl allows (WCAG 1.3.1).
function Field({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return <div className={`grid min-w-0 grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-2 py-0.5 lg:grid-cols-[5.5rem_minmax(0,1fr)] ${className}`}>
    <dt className="text-xs text-text-muted">{label}</dt>
    <dd className="m-0 min-w-0">{children}</dd>
  </div>;
}

function SourceLine({ workspaceId, source }: { workspaceId: string; source: TaskSource }) {
  const link = "inline-flex min-w-0 items-center gap-1 text-[0.8125rem] font-medium text-brand-link underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring";
  const quote = source.quote ? <blockquote className="m-0 mt-1.5 border-l-2 border-callout-line pl-2.5 text-[0.8125rem] leading-5 text-text-secondary wrap-anywhere">{source.quote}</blockquote> : null;
  switch (source.kind) {
    case "FOLLOW_UP":
      return <div><p className="m-0 inline-flex items-center gap-1 text-[0.8125rem] text-text-primary"><Quote size={12} aria-hidden="true" />A follow-up of the decision</p>{quote}</div>;
    case "ACTION_ITEM":
      return <div>{source.readable && source.pageId
        ? <Link href={`/workspace/${workspaceId}/pages/${source.pageId}${source.blockId ? `#b-${source.blockId}` : ""}`} className={link}><FileText size={12} aria-hidden="true" /><span className="truncate">{source.title}</span></Link>
        : <p className="m-0 text-[0.8125rem] text-text-secondary">{source.title}</p>}{quote}</div>;
    case "MESSAGE":
      return <div>{source.readable && source.conversationId
        ? <Link href={`/workspace/${workspaceId}/c/${source.conversationId}${source.messageId ? `?m=${source.messageId}` : ""}`} className={link}><MessageSquare size={12} aria-hidden="true" /><span className="truncate">{source.title}</span></Link>
        : <p className="m-0 text-[0.8125rem] text-text-secondary">{source.title}</p>}{quote}</div>;
    case "COMMENT":
      return <div>{source.discussionId
        ? <Link href={`/workspace/${workspaceId}/discussions/${source.discussionId}${source.commentId ? `#comment-${source.commentId}` : ""}`} className={link}><MessageSquare size={12} aria-hidden="true" /><span className="truncate">{source.title}</span></Link>
        : <p className="m-0 text-[0.8125rem] text-text-secondary">{source.title}</p>}{quote}</div>;
  }
}

export function TaskRail({ workspaceId, task }: { workspaceId: string; task: TaskDetail }) {
  const { update } = useTaskActions(workspaceId);
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const change = (fields: Omit<UpdateTaskInput, "workspaceId" | "taskId" | "expectedUpdatedAt">) => update.mutate({ workspaceId, taskId: task.id, ...fields });
  const error = taskError(update.error, "That change didn't save. Please try again.");
  const decision = task.decision;
  const summary = [STATUS_LABELS[task.status], task.assignee?.label ?? "No one", task.dueOn ? `Due ${dueText(task.dueOn)}` : null, PRIORITY_LABELS[task.priority]].filter(Boolean).join(" · ");

  return <section aria-labelledby={`${id}-title`} className="min-w-0 rounded-2xl border border-border-subtle bg-surface p-3 shadow-card lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none">
    <h2 id={`${id}-title`} className="sr-only">Details</h2>
    <button
      type="button"
      aria-expanded={expanded}
      aria-controls={`${id}-fields`}
      onClick={() => setExpanded((value) => !value)}
      className="flex min-h-9 w-full min-w-0 items-center justify-between gap-2 rounded-lg px-1 text-left text-[0.8125rem] text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring lg:hidden"
    >
      <span className="truncate"><span className="font-medium">Details</span> <span className="text-text-secondary">· {summary}</span></span>
      <ChevronDown size={15} aria-hidden="true" className={`shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`} />
    </button>
    <dl id={`${id}-fields`} className={`m-0 mt-2 min-w-0 space-y-1 lg:mt-0 lg:block ${expanded ? "block" : "hidden"}`}>
      <Field label="Status"><StatusMenu status={task.status} onChange={(status) => change({ status })} label={`Status of ${task.key}`} variant="field" /></Field>
      <Field label="Priority"><PriorityMenu priority={task.priority} onChange={(priority) => change({ priority })} label={`Priority of ${task.key}`} variant="field" /></Field>
      <Field label="Assignee"><AssigneeMenu workspaceId={workspaceId} assigneeId={task.assignee?.id ?? null} currentLabel={task.assignee?.label} onChange={(assigneeId) => change({ assigneeId })} label={`Assignee of ${task.key}`} variant="field" /></Field>
      <Field label="Due date"><DueDateMenu dueOn={task.dueOn} onChange={(dueOn) => change({ dueOn })} label={`Due date of ${task.key}`} variant="field" open={isOpen(task.status)} /></Field>
      <Field label="Estimate"><EstimateMenu estimate={task.estimate} onChange={(estimate) => change({ estimate })} label={`Estimate of ${task.key}`} variant="field" /></Field>
      <div className="border-t border-border-subtle pt-2">
        <dt className="m-0 mb-1 text-xs text-text-muted">Which decision does this serve?</dt>
        <dd className="m-0 min-w-0">
          <DecisionPicker workspaceId={workspaceId} value={decision?.id ?? null} onChange={(decisionId) => change({ decisionId })} label={`Decision ${task.key} serves:`} />
          {decision ? <div className="mt-1.5 flex flex-wrap items-center gap-1.5 px-1">
            <Link href={`/workspace/${workspaceId}/decisions/${decision.id}`} className="inline-flex items-center gap-1 text-xs font-medium text-brand-link underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">
              <Scale size={12} aria-hidden="true" />Open the decision
            </Link>
            {decision.status === "SUPERSEDED" ? <StatusPill tone="replaced" className="!py-px text-[11px]">{CHIP_COPY.replaced}</StatusPill> : null}
            {decision.deliveredAt ? <StatusPill tone="decided" className="!py-px text-[11px]">Delivered</StatusPill> : null}
          </div> : null}
        </dd>
      </div>
      <Field label="Created by" className="border-t border-border-subtle !pt-2"><span className="text-[0.8125rem] text-text-primary">{task.createdBy.label}</span></Field>
      {task.source ? <div className="mt-1"><dt className="m-0 mb-1 text-xs text-text-muted">Source</dt><dd className="m-0 min-w-0"><SourceLine workspaceId={workspaceId} source={task.source} /></dd></div> : null}
    </dl>
    {error ? <p role="alert" className="m-0 mt-2 text-xs text-danger">{error}</p> : null}
  </section>;
}
