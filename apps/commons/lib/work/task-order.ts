import type { MyTasksGroup, TaskGroup, TaskPriorityValue, TaskSort, TaskStatusValue } from "@repo/validators/task";

import { comparePositions } from "../pages/order";
import { priorityRank, statusRank } from "./statuses";

// How the Tasks page orders, groups and pages its rows (work FRD, F2, FR-5;
// TDD, Tasks and delivery). The server loads the slim rows a filter matches,
// orders them here, counts each group and returns one page of 50; the board
// (row 5) and My tasks use the same comparisons. Pure, so the order is the
// same in tests, on the server and in the browser.

export type OrderableTask = {
  id: string;
  number: number;
  status: TaskStatusValue;
  priority: TaskPriorityValue;
  position: string;
  dueOn: Date | null;
  createdAt: Date;
  updatedAt: Date;
  assigneeId: string | null;
  projectId: string | null;
  decisionId: string | null;
};

// Names and numbers groups sort by: assignees and projects by name, decisions
// newest number first. Unknown ids sort after known ones, "none" last.
export type GroupLabels = {
  assignees?: ReadonlyMap<string, string>;
  projects?: ReadonlyMap<string, string>;
  decisions?: ReadonlyMap<string, number | null>;
};

const DAY_MS = 24 * 60 * 60 * 1000;

export function groupValue(task: OrderableTask, group: TaskGroup): string | null {
  switch (group) {
    case "status": return task.status;
    case "priority": return task.priority;
    case "assignee": return task.assigneeId;
    case "project": return task.projectId;
    case "decision": return task.decisionId;
    case "none": return null;
  }
}

const text = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" });

// The order of groups on the page.
export function compareGroupValues(group: TaskGroup, labels: GroupLabels = {}) {
  return (a: string | null, b: string | null): number => {
    if (a === b) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    switch (group) {
      case "status": return statusRank(a as TaskStatusValue) - statusRank(b as TaskStatusValue);
      case "priority": return priorityRank(a as TaskPriorityValue) - priorityRank(b as TaskPriorityValue);
      case "assignee": return text(labels.assignees?.get(a) ?? "￿", labels.assignees?.get(b) ?? "￿") || text(a, b);
      case "project": return text(labels.projects?.get(a) ?? "￿", labels.projects?.get(b) ?? "￿") || text(a, b);
      case "decision": return (labels.decisions?.get(b) ?? 0) - (labels.decisions?.get(a) ?? 0) || text(a, b);
      case "none": return 0;
    }
  };
}

const time = (value: Date | null) => (value ? value.getTime() : null);

// Within a group. "Manual" follows the board: status, then position (FR-5, FR-37).
export function compareTasks(sort: TaskSort) {
  return (a: OrderableTask, b: OrderableTask): number => {
    let byField = 0;
    switch (sort) {
      case "manual":
        byField = statusRank(a.status) - statusRank(b.status) || comparePositions(a.position, b.position);
        break;
      case "priority":
        byField = priorityRank(a.priority) - priorityRank(b.priority) || comparePositions(a.position, b.position);
        break;
      case "due": {
        const [x, y] = [time(a.dueOn), time(b.dueOn)];
        byField = x === y ? 0 : x === null ? 1 : y === null ? -1 : x - y;
        byField ||= priorityRank(a.priority) - priorityRank(b.priority);
        break;
      }
      case "created":
        byField = b.createdAt.getTime() - a.createdAt.getTime();
        break;
      case "updated":
        byField = b.updatedAt.getTime() - a.updatedAt.getTime();
        break;
    }
    // Newest number last, so equal keys keep creation order.
    return byField || a.number - b.number;
  };
}

// Rows in page order: by group, then by the sort.
export function orderTasks<T extends OrderableTask>(tasks: readonly T[], group: TaskGroup, sort: TaskSort, labels: GroupLabels = {}): T[] {
  const byGroup = compareGroupValues(group, labels);
  const bySort = compareTasks(sort);
  return [...tasks].sort((a, b) => byGroup(groupValue(a, group), groupValue(b, group)) || bySort(a, b));
}

// One count per group present, in page order (FR-5's group headers).
export function groupCounts(tasks: readonly OrderableTask[], group: TaskGroup, labels: GroupLabels = {}): { value: string | null; count: number }[] {
  if (group === "none") return [{ value: null, count: tasks.length }];
  const counts = new Map<string | null, number>();
  for (const task of tasks) {
    const value = groupValue(task, group);
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const byGroup = compareGroupValues(group, labels);
  return [...counts.entries()].sort(([a], [b]) => byGroup(a, b)).map(([value, count]) => ({ value, count }));
}

// The cursor names the last row shown and its offset: the next page starts
// after that row when it is still there, at the offset otherwise.
export function encodeTaskCursor(offset: number, lastId: string): string {
  return Buffer.from(JSON.stringify({ o: offset, id: lastId })).toString("base64url");
}

export function cursorStart(cursor: string | undefined, ordered: readonly { id: string }[]): number {
  if (!cursor) return 0;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString()) as { o?: unknown; id?: unknown };
    const offset = typeof parsed.o === "number" && Number.isInteger(parsed.o) && parsed.o >= 0 ? parsed.o : 0;
    if (typeof parsed.id === "string") {
      if (ordered[offset - 1]?.id === parsed.id) return offset;
      const index = ordered.findIndex((row) => row.id === parsed.id);
      if (index >= 0) return index + 1;
    }
    return Math.min(offset, ordered.length);
  } catch {
    return 0;
  }
}

// My tasks (FR-8) and the due filter: days are 00:00 UTC of the calendar
// day, like stored due dates; today is the member's day in their zone.
export function dueBucket(dueOn: Date | string | null, today: Date): MyTasksGroup {
  if (!dueOn) return "none";
  const due = new Date(dueOn).getTime();
  const start = today.getTime();
  if (due < start) return "overdue";
  if (due < start + DAY_MS) return "today";
  if (due < start + 7 * DAY_MS) return "week";
  return "later";
}

export const MY_TASKS_GROUPS: readonly MyTasksGroup[] = ["overdue", "today", "week", "later", "none"];

export const MY_TASKS_GROUP_LABELS: Record<MyTasksGroup, string> = {
  overdue: "Overdue",
  today: "Today",
  week: "This week",
  later: "Later",
  none: "No date",
};

export function addDays(day: Date, days: number): Date {
  return new Date(day.getTime() + days * DAY_MS);
}
