"use client";

import { ArrowUpDown, Rows3 } from "lucide-react";

import { TASK_GROUPS, TASK_SORTS, type TaskGroup, type TaskSort } from "@repo/validators/task";
import { GROUP_LABELS, SORT_LABELS } from "@/lib/work/task-filters";

import { ListboxMenu } from "./ListboxMenu";

// Group by and Sort for the Tasks page (work FRD, F2.1, FR-5): status
// (default), assignee, priority, project, decision or none; manual order
// (the board's), priority, due date, created or updated.
export function GroupSortMenu({ group, sort, onGroup, onSort }: {
  group: TaskGroup;
  sort: TaskSort;
  onGroup: (group: TaskGroup) => void;
  onSort: (sort: TaskSort) => void;
}) {
  return <div role="group" aria-label="Grouping and order" className="flex flex-wrap items-center gap-2">
    <ListboxMenu<TaskGroup>
      label={`Group by: ${GROUP_LABELS[group]}`}
      value={group}
      options={TASK_GROUPS.map((value) => ({ value, label: GROUP_LABELS[value] }))}
      onChange={onGroup}
      align="end"
      trigger={<><Rows3 size={14} aria-hidden="true" className="text-text-muted" /><span><span className="text-text-muted">Group by:</span> {GROUP_LABELS[group]}</span></>}
    />
    <ListboxMenu<TaskSort>
      label={`Sort by: ${SORT_LABELS[sort]}`}
      value={sort}
      options={TASK_SORTS.map((value) => ({ value, label: SORT_LABELS[value] }))}
      onChange={onSort}
      align="end"
      trigger={<><ArrowUpDown size={14} aria-hidden="true" className="text-text-muted" /><span><span className="text-text-muted">Sort by:</span> {SORT_LABELS[sort]}</span></>}
    />
  </div>;
}
