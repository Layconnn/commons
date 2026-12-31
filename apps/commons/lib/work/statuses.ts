import type { TaskPriorityValue, TaskStatusValue } from "@repo/validators/task";

// Task statuses as the work features treat them (work FRD, FR-4, FR-23, F9.1).

// Open: anything not Done or Canceled.
export const OPEN_STATUSES: readonly TaskStatusValue[] = ["BACKLOG", "TODO", "IN_PROGRESS", "IN_REVIEW"];
export const CLOSED_STATUSES: readonly TaskStatusValue[] = ["DONE", "CANCELED"];
// Statuses that count as started (FR-4: startedAt is set on the first one).
export const STARTED_STATUSES: readonly TaskStatusValue[] = ["IN_PROGRESS", "IN_REVIEW"];

export function isOpen(status: TaskStatusValue): boolean {
  return OPEN_STATUSES.includes(status);
}

export function isClosed(status: TaskStatusValue): boolean {
  return !isOpen(status);
}

// Board columns by status (F9.1): Canceled is hidden unless shown.
export const BOARD_STATUS_ORDER: readonly TaskStatusValue[] = ["BACKLOG", "TODO", "IN_PROGRESS", "IN_REVIEW", "DONE", "CANCELED"];

export function boardStatuses(showCanceled: boolean): readonly TaskStatusValue[] {
  return showCanceled ? BOARD_STATUS_ORDER : BOARD_STATUS_ORDER.filter((status) => status !== "CANCELED");
}

// Priority order for sorting and board columns: Urgent first, None last.
export const PRIORITY_ORDER: readonly TaskPriorityValue[] = ["URGENT", "HIGH", "MEDIUM", "LOW", "NONE"];

export function priorityRank(priority: TaskPriorityValue): number {
  return PRIORITY_ORDER.indexOf(priority);
}

export function statusRank(status: TaskStatusValue): number {
  return BOARD_STATUS_ORDER.indexOf(status);
}
