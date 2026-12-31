"use client";

import Link from "next/link";
import { CalendarDays, GripVertical, Minus, SignalHigh, SignalLow, SignalMedium, Siren, type LucideIcon } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";

import type { TaskListItem, TaskPriorityValue } from "@repo/validators/task";
import { UserAvatar } from "@/components/common/UserAvatar";
import { PullRequestBadge } from "@/components/work/github/LinkStateBadge";
import { CHIP_COPY, PRIORITY_LABELS } from "@/lib/work/labels";

// A task on a board (work FRD, F9.2): key, title, priority, assignee, due
// date, decision chip and pull request state (row 7's badge slot). The
// title link is the card's one tab stop: Enter opens the task, Space picks
// the card up on a board (FR-36), and the Move to… menu beside it is the
// dragging alternative (WCAG 2.5.7). Priority, due date and decision are
// written out for assistive technology, never icon or colour alone (NFR-5).
export type TaskCardProps = {
  workspaceId: string;
  task: TaskListItem;
  // Board wiring (Board.tsx); without it the card is a plain link.
  draggable?: boolean;
  pickedUp?: boolean;
  onDragStart?: (taskId: string) => void;
  onDragEnd?: () => void;
  onKeyDown?: (event: KeyboardEvent<HTMLAnchorElement>) => void;
  menu?: ReactNode;
  // The id of the keyboard hint for the board.
  describedBy?: string;
};

const PRIORITY_ICON: Record<TaskPriorityValue, LucideIcon> = {
  NONE: Minus,
  URGENT: Siren,
  HIGH: SignalHigh,
  MEDIUM: SignalMedium,
  LOW: SignalLow,
};

const dueFormat = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", timeZone: "UTC" });

const localDay = (now: Date) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

// Due dates are calendar days (00:00 UTC), compared with today where the
// viewer is. Closed tasks are never overdue.
export function dueState(dueOn: Date | string | null, closed: boolean, now = new Date()): "overdue" | "today" | "later" | null {
  if (!dueOn) return null;
  if (closed) return "later";
  const due = new Date(dueOn).toISOString().slice(0, 10);
  const today = localDay(now);
  return due < today ? "overdue" : due === today ? "today" : "later";
}

export function taskHref(workspaceId: string, task: Pick<TaskListItem, "key">) {
  return `/workspace/${workspaceId}/tasks/${encodeURIComponent(task.key)}`;
}

export function TaskCard({ workspaceId, task, draggable = false, pickedUp = false, onDragStart, onDragEnd, onKeyDown, menu, describedBy }: TaskCardProps) {
  const PriorityIcon = PRIORITY_ICON[task.priority];
  const closed = task.status === "DONE" || task.status === "CANCELED";
  const due = dueState(task.dueOn, closed);
  return <article
    data-card-id={task.id}
    draggable={draggable}
    aria-label={task.key}
    onDragStart={draggable ? (event) => {
      event.dataTransfer.setData("text/x-commons-task", task.id);
      event.dataTransfer.effectAllowed = "move";
      onDragStart?.(task.id);
    } : undefined}
    onDragEnd={onDragEnd}
    className={`group relative flex min-w-0 flex-col gap-2 rounded-lg border bg-surface p-2.5 shadow-card transition-[box-shadow,border-color,transform] duration-150 ease-out motion-reduce:transition-none ${pickedUp ? "z-10 -translate-y-0.5 border-focus-ring shadow-lift" : "border-border-subtle hover:border-border hover:shadow-lift"}`}
  >
    <div className="flex min-w-0 items-start gap-1.5">
      {draggable ? <GripVertical size={14} aria-hidden="true" className="mt-0.5 shrink-0 cursor-grab text-text-muted" /> : null}
      <div className="min-w-0 flex-1">
        <p aria-hidden="true" className="m-0 font-mono text-[11px] uppercase tracking-[0.06em] text-text-muted">{task.key}</p>
        <Link
          href={taskHref(workspaceId, task)}
          draggable={false}
          onKeyDown={onKeyDown}
          aria-describedby={describedBy}
          className={`mt-0.5 block break-words text-[0.8125rem] font-medium leading-5 underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${closed ? "text-text-secondary" : "text-text-primary"}`}
        >
          <span className="sr-only">{task.key} </span>{task.title}
        </Link>
      </div>
      {menu ? <div className="-mr-1 -mt-1 shrink-0">{menu}</div> : null}
    </div>
    <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-text-secondary">
      <span className="inline-flex items-center gap-1 rounded-md bg-surface-subtle px-1.5 py-0.5" title={PRIORITY_LABELS[task.priority]}>
        <PriorityIcon size={12} aria-hidden="true" />
        <span className={task.priority === "NONE" ? "sr-only" : ""}>{PRIORITY_LABELS[task.priority]}</span>
      </span>
      {task.decision
        ? <span className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-md bg-callout px-1.5 py-0.5" title={task.decision.question}>
          <span className="sr-only">Serves decision </span>
          <span className="shrink-0 font-mono text-[11px]">{task.decision.number ? `D${task.decision.number}` : "D"}</span>
          <span className="min-w-0 truncate">{task.decision.question}</span>
        </span>
        : <span className="rounded-md border border-dashed border-border px-1.5 py-0.5 text-text-muted">{CHIP_COPY.noDecision}</span>}
      {/* H5 slots (task card badges): work rows replace their own placeholder with one line. */}
      <PullRequestBadge pullRequest={task.pullRequest} />
      {/* /H5 slots */}
      <span className="ml-auto flex items-center gap-1.5">
        {due ? <span className={`inline-flex items-center gap-1 ${due === "overdue" ? "font-medium text-danger" : due === "today" ? "font-medium text-text-primary" : ""}`}>
          <CalendarDays size={12} aria-hidden="true" />
          <span className="sr-only">{due === "overdue" ? "Overdue, due" : due === "today" ? "Due today," : "Due"} </span>
          {dueFormat.format(new Date(task.dueOn!))}
        </span> : null}
        {task.assignee
          ? <span className="inline-flex items-center" title={task.assignee.label}>
            <UserAvatar name={task.assignee.label} photo={task.assignee.avatarKey} className="size-5 text-[9px]" />
            <span className="sr-only">Assigned to {task.assignee.label}</span>
          </span>
          : null}
      </span>
    </div>
  </article>;
}
