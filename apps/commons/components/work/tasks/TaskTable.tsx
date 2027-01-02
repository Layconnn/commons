"use client";

import { GitPullRequest } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { KeyboardEvent, ReactNode } from "react";

import type { TaskListItem } from "@repo/validators/task";
import { DataTable, type DataColumn } from "@/components/ui/DataTable";
import { linkStateLabel, PRIORITY_LABELS, STATUS_LABELS } from "@/lib/work/labels";
import { isOpen } from "@/lib/work/statuses";

import { AssigneeMenu } from "./AssigneeMenu";
import { DueDateMenu, dueText } from "./DueDateMenu";
import { estimateLabel } from "./EstimateMenu";
import { PriorityMenu } from "./PriorityMenu";
import { StatusMenu } from "./StatusMenu";
import { taskHref, taskName, type ActionTask, type useTaskMenu } from "./TaskActions";
import { isTypingTarget } from "./TaskForm";

// The Tasks page's rows (work FRD, F2.2, FR-6), one line each: status, key
// and title, then priority, assignee, due date and project where there
// is room; the rest is in the details. The row itself takes focus: Up and Down move between rows,
// Enter opens the task, and S, P, A and D open its status, priority,
// assignee and due date menus, or their dialogs when the column has no room.

export type TaskChange = Partial<Pick<TaskListItem, "status" | "priority">> & { assigneeId?: string | null; dueOn?: string | null };

type Quick = "status" | "priority" | "assignee" | "due";
const KEYS: Record<string, Quick | undefined> = { s: "status", p: "priority", a: "assignee", d: "due" };

/** A task's key and title on one line, for the first column of any task list. */
export function TaskTitle({ task, before, after }: { task: ActionTask; before?: ReactNode; after?: ReactNode }) {
  return <span className="flex min-w-0 items-center gap-2">
    {before}
    <span className="max-w-[5.5rem] shrink-0 truncate tabular-nums text-text-muted">{task.key}</span>
    <Link href={taskHref(task)} className={`min-w-0 truncate font-semibold underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring ${isOpen(task.status) ? "text-text-primary" : "text-text-muted line-through decoration-text-muted/50"}`}>{task.title}</Link>
    {after}
  </span>;
}

// A quick menu in a cell: the key for it finds it by name, and its own
// padding lines its words up with the column's.
function QuickCell({ name, children }: { name: Quick; children: ReactNode }) {
  return <div data-quick={name} className={`flex min-w-0 ${name === "status" ? "shrink-0" : "-ml-1.5"}`}>{children}</div>;
}

function focusSibling(row: HTMLElement, step: 1 | -1) {
  const rows = Array.from(document.querySelectorAll<HTMLElement>("[data-task-row]"));
  rows[rows.indexOf(row) + step]?.focus();
}

export function TaskTable({ label, tasks, hideHeader, tabRow, onFocusRow, onChange, menu }: {
  label: string;
  tasks: TaskListItem[];
  hideHeader?: boolean;
  // Roving focus: one row in the list is in the tab order.
  tabRow: string | undefined;
  onFocusRow: (taskId: string) => void;
  onChange: (task: TaskListItem, change: TaskChange) => void;
  menu: ReturnType<typeof useTaskMenu>;
}) {
  const router = useRouter();

  const onKeyDown = (task: TaskListItem) => (event: KeyboardEvent<HTMLTableRowElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
    const row = event.currentTarget;
    // The row's menu and its dialogs render elsewhere, but their keys arrive here too.
    if (!row.contains(event.target as Node)) return;
    const onRow = event.target === row;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!onRow && ((event.target as HTMLElement).closest("[aria-haspopup]") || isTypingTarget(event.target))) return;
      event.preventDefault();
      focusSibling(row, event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (!onRow || event.shiftKey) return;
    if (event.key === "Enter") { event.preventDefault(); router.push(taskHref(task)); return; }
    const quick = KEYS[event.key.toLowerCase()];
    if (!quick) return;
    event.preventDefault();
    const control = row.querySelector<HTMLElement>(`[data-quick="${quick}"]`);
    const cell = control?.closest("td, th");
    if (control && cell && getComputedStyle(cell).display !== "none") control.querySelector("button")?.click();
    else menu.open(quick, task);
  };

  const columns: [DataColumn<TaskListItem>, ...DataColumn<TaskListItem>[]] = [
    {
      key: "task", header: "Task", plain: true,
      cell: (task) => <TaskTitle
        task={task}
        before={<QuickCell name="status"><StatusMenu status={task.status} onChange={(status) => onChange(task, { status })} label={`Status of ${task.key}`} variant="ghost" iconOnly /></QuickCell>}
        after={task.pullRequest ? <span className="hidden shrink-0 text-text-muted @min-[30rem]:inline-flex" title={`Pull request: ${linkStateLabel(task.pullRequest.state, task.pullRequest.reviewRequested)}`}>
          <GitPullRequest size={14} aria-hidden="true" /><span className="sr-only">Pull request: {linkStateLabel(task.pullRequest.state, task.pullRequest.reviewRequested)}</span>
        </span> : null}
      />,
    },
    { key: "status", header: "Status", from: "details", cell: (task) => STATUS_LABELS[task.status] },
    {
      key: "priority", header: "Priority", width: "w-28", from: "lg", plain: true, detail: (task) => PRIORITY_LABELS[task.priority],
      cell: (task) => <QuickCell name="priority"><PriorityMenu priority={task.priority} onChange={(priority) => onChange(task, { priority })} label={`Priority of ${task.key}`} variant="ghost" /></QuickCell>,
    },
    {
      key: "assignee", header: "Assignee", width: "w-40", from: "lg", plain: true, detail: (task) => task.assignee?.label ?? "No one",
      cell: (task) => <QuickCell name="assignee"><AssigneeMenu workspaceId={task.workspaceId} assigneeId={task.assignee?.id ?? null} currentLabel={task.assignee?.label} onChange={(assigneeId) => onChange(task, { assigneeId })} label={`Assignee of ${task.key}`} variant="ghost" /></QuickCell>,
    },
    {
      key: "due", header: "Due date", width: "w-32", from: "sm", plain: true, detail: (task) => dueText(task.dueOn),
      cell: (task) => <QuickCell name="due"><DueDateMenu dueOn={task.dueOn} onChange={(dueOn) => onChange(task, { dueOn })} label={`Due date of ${task.key}`} variant="ghost" open={isOpen(task.status)} align="end" /></QuickCell>,
    },
    { key: "project", header: "Project", width: "w-36", from: "xl", cell: (task) => task.project ? `${task.project.icon ? `${task.project.icon} ` : ""}${task.project.name}` : <span className="text-text-muted">No project</span> },
    {
      key: "decision", header: "Decision", from: "details",
      cell: (task) => task.decision
        ? <Link href={`/workspace/${task.workspaceId}/decisions/${task.decision.id}`} className="text-brand-link underline-offset-4 hover:underline">{task.decision.number ? `D${task.decision.number} · ` : ""}{task.decision.question}</Link>
        : "No decision",
    },
    { key: "cycle", header: "Cycle", from: "details", cell: (task) => task.cycle ? `Cycle ${task.cycle.number}` : "No cycle" },
    { key: "estimate", header: "Estimate", from: "details", cell: (task) => estimateLabel(task.estimate) },
    { key: "pull", header: "Pull request", from: "details", cell: (task) => task.pullRequest ? linkStateLabel(task.pullRequest.state, task.pullRequest.reviewRequested) : "None" },
  ];

  return <DataTable
    label={label}
    columns={columns}
    rows={tasks}
    rowKey={(task) => task.id}
    rowName={taskName}
    hideHeader={hideHeader}
    button={menu.openTask}
    actions={menu.actions}
    rowProps={(task) => ({
      "data-task-row": "",
      "data-task-id": task.id,
      tabIndex: task.id === tabRow ? 0 : -1,
      "aria-label": `${task.key}: ${task.title}`,
      "aria-keyshortcuts": "Enter S P A D",
      onKeyDown: onKeyDown(task),
      onFocus: () => onFocusRow(task.id),
      className: "focus-visible:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring",
    })}
  />;
}
