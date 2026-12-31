import type { WorkSweepStep } from "./types";

// Due notifications (work FRD, FR-11): open tasks with an assignee whose
// dueOn is today in the assignee's zone, after DUE_HOUR, and
// dueNotifiedFor IS DISTINCT FROM dueOn, get one task_due event (dedupe
// task-due:<taskId>:<day>); then dueNotifiedFor is set.
//
// Cross-row stub (row 1): row 2 replaces the body. Until then nobody is told.
export const tasksDue: WorkSweepStep = async (now, deadline) => {
  void now;
  void deadline;
  return { done: true, count: 0 };
};
