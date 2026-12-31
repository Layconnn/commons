"use client";

import { FolderKanban, GitPullRequest, Repeat, Scale } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, type KeyboardEvent } from "react";

import type { TaskListItem } from "@repo/validators/task";
import { linkStateLabel } from "@/lib/work/labels";
import { isOpen } from "@/lib/work/statuses";

import { AssigneeMenu } from "./AssigneeMenu";
import { DueDateMenu } from "./DueDateMenu";
import type { ListboxMenuHandle } from "./ListboxMenu";
import { PriorityMenu } from "./PriorityMenu";
import { StatusMenu } from "./StatusMenu";
import { isTypingTarget } from "./TaskForm";

// One row of the Tasks page (work FRD, F2.2, FR-6): key, priority, status,
// title, decision chip, project, cycle, pull request state, due date and
// assignee. The row itself takes focus: Up and Down move between rows,
// Enter opens the task, and S, P, A and D open its status, priority,
// assignee and due date menus, so a change never needs the task opened.

export type TaskChange = Partial<Pick<TaskListItem, "status" | "priority">> & { assigneeId?: string | null; dueOn?: string | null };

export const taskHref = (task: Pick<TaskListItem, "workspaceId" | "key">) => `/workspace/${task.workspaceId}/tasks/${task.key}`;

function focusSibling(row: HTMLElement, step: 1 | -1) {
  const rows = Array.from(document.querySelectorAll<HTMLElement>("[data-task-row]"));
  const next = rows[rows.indexOf(row) + step];
  next?.focus();
}

const chip = "inline-flex min-h-6 max-w-[12rem] items-center gap-1 rounded-md border border-border-subtle px-1.5 text-xs text-text-secondary";

export function TaskRow({ task, onChange, disabled = false, focusable }: {
  task: TaskListItem;
  onChange: (task: TaskListItem, change: TaskChange) => void;
  disabled?: boolean;
  // Roving focus: one row in the list is in the tab order.
  focusable: boolean;
}) {
  const router = useRouter();
  const statusMenu = useRef<ListboxMenuHandle>(null);
  const priorityMenu = useRef<ListboxMenuHandle>(null);
  const assigneeMenu = useRef<ListboxMenuHandle>(null);
  const dueMenu = useRef<ListboxMenuHandle>(null);
  const onKeyDown = (event: KeyboardEvent<HTMLLIElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const onRow = event.target === event.currentTarget;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!onRow && isTypingTarget(event.target)) return;
      event.preventDefault();
      focusSibling(event.currentTarget, event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (!onRow) return;
    if (event.key === "Enter") { event.preventDefault(); router.push(taskHref(task)); return; }
    const menu = ({ s: statusMenu, p: priorityMenu, a: assigneeMenu, d: dueMenu } as Record<string, typeof statusMenu | undefined>)[event.key.toLowerCase()];
    if (menu && !event.shiftKey) { event.preventDefault(); menu.current?.open(); }
  };
  const name = `${task.key}`;
  const open = isOpen(task.status);
  return <li
    data-task-row=""
    data-task-id={task.id}
    tabIndex={focusable ? 0 : -1}
    aria-label={`${task.key}: ${task.title}`}
    aria-keyshortcuts="Enter S P A D"
    onKeyDown={onKeyDown}
    className="canopy-row group flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-t border-border-subtle px-3 py-2 first:rounded-t-2xl first:border-t-0 last:rounded-b-2xl hover:bg-surface-subtle focus-visible:bg-surface-subtle focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring sm:flex-nowrap sm:px-4"
  >
    <div className="flex min-w-0 flex-[1_1_100%] items-center gap-1.5 sm:flex-1">
      <PriorityMenu priority={task.priority} onChange={(priority) => onChange(task, { priority })} disabled={disabled} label={`Priority of ${name}`} variant="ghost" iconOnly menuRef={priorityMenu} />
      <span className="w-[4.5rem] shrink-0 truncate font-mono text-xs text-text-muted">{task.key}</span>
      <StatusMenu status={task.status} onChange={(status) => onChange(task, { status })} disabled={disabled} label={`Status of ${name}`} variant="ghost" iconOnly menuRef={statusMenu} />
      <Link href={taskHref(task)} tabIndex={-1} className={`min-w-0 flex-1 truncate text-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring ${open ? "text-text-primary" : "text-text-muted line-through decoration-text-muted/50"}`}>
        {task.title}
      </Link>
    </div>
    <div className="flex min-w-0 flex-wrap items-center gap-1.5 pl-7 sm:shrink-0 sm:flex-nowrap sm:pl-0">
      {task.decision ? <Link href={`/workspace/${task.workspaceId}/decisions/${task.decision.id}`} tabIndex={-1} title={task.decision.question} className={`${chip} hover:bg-surface-hover`}>
        <Scale size={12} aria-hidden="true" /><span className="sr-only">Decision: </span><span className="truncate">{task.decision.number ? `D${task.decision.number}` : "Decision"}</span>
      </Link> : null}
      {task.project ? <span className={chip}><FolderKanban size={12} aria-hidden="true" /><span className="sr-only">Project: </span><span className="truncate">{task.project.icon ? `${task.project.icon} ` : ""}{task.project.name}</span></span> : null}
      {task.cycle ? <span className={chip}><Repeat size={12} aria-hidden="true" /><span className="truncate">Cycle {task.cycle.number}</span></span> : null}
      {task.pullRequest ? <span className={chip} title={`Pull request: ${linkStateLabel(task.pullRequest.state, task.pullRequest.reviewRequested)}`}>
        <GitPullRequest size={12} aria-hidden="true" /><span className="sr-only">Pull request: </span><span>{linkStateLabel(task.pullRequest.state, task.pullRequest.reviewRequested)}</span>
      </span> : null}
      <DueDateMenu dueOn={task.dueOn} onChange={(dueOn) => onChange(task, { dueOn })} disabled={disabled} label={`Due date of ${name}`} variant="ghost" iconOnly={!task.dueOn} open={open} menuRef={dueMenu} />
      <AssigneeMenu workspaceId={task.workspaceId} assigneeId={task.assignee?.id ?? null} currentLabel={task.assignee?.label} onChange={(assigneeId) => onChange(task, { assigneeId })} disabled={disabled} label={`Assignee of ${name}`} variant="ghost" iconOnly menuRef={assigneeMenu} />
    </div>
  </li>;
}
