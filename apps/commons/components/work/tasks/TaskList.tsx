"use client";

import { ListTodo, Plus } from "lucide-react";
import { useMemo, useState } from "react";

import type { TaskGroup, TaskListItem, TaskPriorityValue, TaskStatusValue } from "@repo/validators/task";
import { ErrorState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { Kbd } from "@/components/ui/Canopy";
import { taskError, useTaskActions, useTaskList, type TaskListQuery } from "@/hooks/useTask";
import { EMPTY_COPY, PRIORITY_LABELS, STATUS_LABELS } from "@/lib/work/labels";

import { PriorityIcon, StatusIcon } from "./TaskIcons";
import { TaskRow, type TaskChange } from "./TaskRow";

// The Tasks page's list (work FRD, F2, FR-5, FR-6): rows in group then sort
// order from the server, 50 at a time, under a header per group with the
// group's count for the whole filter. Quick edits apply from the row; the
// list follows everyone's changes through task.changed (lib/live/rules.ts).

type Section = { value: string | null; label: string; icon: React.ReactNode; count: number; items: TaskListItem[] };

function groupOf(task: TaskListItem, group: TaskGroup): string | null {
  switch (group) {
    case "status": return task.status;
    case "priority": return task.priority;
    case "assignee": return task.assignee?.id ?? null;
    case "project": return task.project?.id ?? null;
    case "decision": return task.decision?.id ?? null;
    case "none": return null;
  }
}

function sectionLabel(task: TaskListItem, group: TaskGroup): { label: string; icon: React.ReactNode } {
  switch (group) {
    case "status": return { label: STATUS_LABELS[task.status], icon: <StatusIcon status={task.status} /> };
    case "priority": return { label: PRIORITY_LABELS[task.priority], icon: <PriorityIcon priority={task.priority} /> };
    case "assignee": return { label: task.assignee?.label ?? "No one", icon: null };
    case "project": return { label: task.project ? `${task.project.icon ? `${task.project.icon} ` : ""}${task.project.name}` : "No project", icon: null };
    case "decision": return { label: task.decision ? (task.decision.number ? `D${task.decision.number} · ${task.decision.question}` : task.decision.question) : "No decision", icon: null };
    case "none": return { label: "Tasks", icon: null };
  }
}

export function sectionsOf(items: TaskListItem[], group: TaskGroup, counts: { value: string | null; count: number }[]): Section[] {
  const sections: Section[] = [];
  for (const task of items) {
    const value = groupOf(task, group);
    const last = sections.at(-1);
    if (last && last.value === value) { last.items.push(task); continue; }
    const { label, icon } = sectionLabel(task, group);
    sections.push({ value, label, icon, count: counts.find((entry) => entry.value === value)?.count ?? 0, items: [task] });
  }
  return sections;
}

export function TaskList({ query, onCreate }: { query: TaskListQuery; onCreate: (defaults?: { status?: TaskStatusValue; priority?: TaskPriorityValue }) => void }) {
  const list = useTaskList(query);
  const { update } = useTaskActions(query.workspaceId);
  const [focusId, setFocusId] = useState<string | null>(null);
  const items = useMemo(() => list.data?.pages.flatMap((page) => page.items) ?? [], [list.data]);
  const counts = useMemo(() => list.data?.pages[0]?.groups ?? [], [list.data]);
  const sections = useMemo(() => sectionsOf(items, query.group, counts), [items, query.group, counts]);
  const total = counts.reduce((sum, entry) => sum + entry.count, 0);
  // The row in the tab order: the last one used, or the first.
  const tabRow = focusId && items.some((task) => task.id === focusId) ? focusId : items[0]?.id;
  const error = taskError(update.error, "That change didn't save. Please try again.");

  const change = (task: TaskListItem, next: TaskChange) => {
    setFocusId(task.id);
    update.mutate({ workspaceId: task.workspaceId, taskId: task.id, ...next });
  };

  if (list.isLoading) {
    return <div role="status" aria-label="Loading tasks" className="overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-card">
      {[1, 2, 3, 4].map((row) => <div key={row} aria-hidden="true" className="flex items-center gap-3 border-t border-border-subtle px-4 py-3 first:border-t-0">
        <span className="h-3 w-12 animate-pulse rounded-sm bg-surface-active" /><span className="h-3 flex-1 animate-pulse rounded-sm bg-surface-subtle" />
      </div>)}
    </div>;
  }
  if (list.error && !list.data) {
    return <ErrorState title="Could not load tasks" description={taskError(list.error, "Please try again in a moment.") ?? undefined} onRetry={() => void list.refetch()} retrying={list.isFetching} />;
  }
  if (!items.length) {
    return <div className="rounded-2xl border border-dashed border-border px-6 py-10">
      <span aria-hidden="true" className="grid size-10 place-items-center rounded-xl bg-callout text-brand-link"><ListTodo size={18} /></span>
      <h2 className="mt-4 font-serif text-[1.5rem] leading-tight text-text-primary">{query.filters && Object.keys(query.filters).length || query.tab !== "all" ? "No tasks match" : "No tasks yet"}</h2>
      <p className="mt-1 max-w-[60ch] text-sm leading-6 text-text-secondary">{query.filters && Object.keys(query.filters).length || query.tab !== "all" ? "Try another tab or clear the filters." : EMPTY_COPY.tasks}</p>
      <Button variant="primary" className="mt-4" icon={<Plus size={15} aria-hidden="true" />} onClick={() => onCreate()}>New task</Button>
    </div>;
  }

  return <div className="min-w-0 space-y-6">
    <p role="status" className="sr-only">{total} {total === 1 ? "task" : "tasks"}</p>
    {error ? <p role="alert" className="m-0 rounded-[10px] border-l-2 border-danger bg-surface-subtle px-3 py-2 text-sm text-danger">{error}</p> : null}
    {sections.map((section, index) => {
      const id = `task-group-${index}`;
      return <section key={`${section.value ?? "none"}-${index}`} aria-labelledby={id} className="min-w-0">
        {query.group !== "none" ? <div className="mb-2 flex items-center justify-between gap-3">
          <h2 id={id} className="m-0 flex min-w-0 items-center gap-2 text-[0.8125rem] font-semibold text-text-primary">
            {section.icon}<span className="truncate">{section.label}</span>
            <span className="font-mono text-[11px] font-normal text-text-muted">{section.count}<span className="sr-only"> {section.count === 1 ? "task" : "tasks"}</span></span>
          </h2>
          {query.group === "status" || query.group === "priority" ? <button
            type="button"
            onClick={() => onCreate(query.group === "status" ? { status: section.value as TaskStatusValue } : { priority: section.value as TaskPriorityValue })}
            aria-label={`New task in ${section.label}`}
            className="grid size-7 place-items-center rounded-md text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring"
          ><Plus size={15} aria-hidden="true" /></button> : null}
        </div> : <h2 id={id} className="sr-only">Tasks</h2>}
        <ul
          aria-labelledby={id}
          onFocus={(event) => { const row = (event.target as HTMLElement).closest<HTMLElement>("[data-task-id]"); if (row?.dataset.taskId) setFocusId(row.dataset.taskId); }}
          className="canopy-rise m-0 list-none overflow-hidden rounded-2xl border border-border-subtle bg-surface p-0 shadow-card">
          {section.items.map((task) => <TaskRow
            key={task.id}
            task={task}
            onChange={change}
            focusable={task.id === tabRow}
          />)}
        </ul>
      </section>;
    })}
    {list.hasNextPage ? <div className="flex justify-center">
      <Button variant="secondary" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{list.isFetchingNextPage ? "Loading…" : `Show more tasks (${items.length} of ${total})`}</Button>
    </div> : null}
    <p className="m-0 hidden text-xs text-text-muted sm:block">On a row: <Kbd>Enter</Kbd> opens it, <Kbd>S</Kbd> status, <Kbd>P</Kbd> priority, <Kbd>A</Kbd> assignee, <Kbd>D</Kbd> due date. <Kbd>C</Kbd> creates a task.</p>
  </div>;
}
