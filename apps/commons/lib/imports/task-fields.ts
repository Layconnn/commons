import type { TaskStatusValue } from "@repo/validators/task";

import { STATUS_LABELS } from "../work/labels";
import type { ImportTable } from "./types";

// A CSV's columns as task fields (H7 FRD, FR-51).
export const TASK_FIELDS = ["title", "description", "status", "assignee", "due", "team", "decision"] as const;
export type TaskField = (typeof TASK_FIELDS)[number];
// The column each field comes from; null leaves it empty.
export type TaskMapping = Record<TaskField, number | null>;

export const TASK_FIELD_LABELS: Record<TaskField, { label: string; hint: string }> = {
  title: { label: "Title", hint: "Required" },
  description: { label: "Description", hint: "Markdown" },
  status: { label: "Status", hint: "By name; anything else becomes Todo" },
  assignee: { label: "Assignee", hint: "Username or email of a member" },
  due: { label: "Due date", hint: "A day, such as 2027-01-31" },
  team: { label: "Team", hint: "The team’s handle" },
  decision: { label: "Decision", hint: "The decision’s number" },
};

const HEADERS: Record<TaskField, RegExp> = {
  title: /^(title|name|task|summary|issue|task name|subject)$/i,
  description: /^(description|details|notes|body|content)$/i,
  status: /^(status|state|stage|column)$/i,
  assignee: /^(assignee|assigned to|owner|person|assign)$/i,
  due: /^(due|due date|due on|deadline|date)$/i,
  team: /^(team|squad|group|team handle)$/i,
  decision: /^(decision|decision number|decision #|d#)$/i,
};

// Columns whose names say what they are; the title falls back to the first.
export function guessTaskMapping(table: ImportTable): TaskMapping {
  const taken = new Set<number>();
  const mapping = Object.fromEntries(TASK_FIELDS.map((field) => {
    const index = table.columns.findIndex((column, at) => !taken.has(at) && HEADERS[field].test(column.name.trim()));
    if (index >= 0) taken.add(index);
    return [field, index >= 0 ? index : null];
  })) as TaskMapping;
  if (mapping.title === null) {
    const free = table.columns.findIndex((_, index) => !taken.has(index));
    mapping.title = free >= 0 ? free : 0;
  }
  return mapping;
}

const SYNONYMS: Record<string, TaskStatusValue> = {
  "to do": "TODO", "not started": "TODO", open: "TODO", new: "TODO", next: "TODO",
  doing: "IN_PROGRESS", started: "IN_PROGRESS", "in development": "IN_PROGRESS", "work in progress": "IN_PROGRESS", wip: "IN_PROGRESS",
  review: "IN_REVIEW", reviewing: "IN_REVIEW",
  complete: "DONE", completed: "DONE", closed: "DONE", finished: "DONE", resolved: "DONE",
  cancelled: "CANCELED", "won't do": "CANCELED", "wont do": "CANCELED",
};
const BY_LABEL = new Map<string, TaskStatusValue>([
  ...(Object.entries(STATUS_LABELS) as [TaskStatusValue, string][]).map(([status, label]) => [label.toLowerCase(), status] as const),
  ...Object.entries(SYNONYMS),
]);

// The status a name means, or null.
export function statusFromText(value: string | undefined): TaskStatusValue | null {
  return BY_LABEL.get((value ?? "").toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim()) ?? null;
}

// "D-12", "#12", "Decision 12" or "12".
export function decisionNumberFromText(value: string): number | null {
  const number = Number(/^(?:decision\s*|d-?|#)?(\d{1,7})$/i.exec(value.trim())?.[1] ?? 0);
  return number > 0 ? number : null;
}
