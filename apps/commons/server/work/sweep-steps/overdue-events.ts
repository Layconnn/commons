import type { WorkSweepStep } from "./types";

// The "task overdue" trigger (work FRD, FR-63): open tasks whose dueOn is
// before today (the assignee's zone, UTC when unassigned) and
// overdueEventFor IS DISTINCT FROM dueOn get one TASK_OVERDUE work event;
// then overdueEventFor is set.
//
// Cross-row stub (row 1): row 9 replaces the body. Until then nothing is written.
export const overdueEvents: WorkSweepStep = async (now, deadline) => {
  void now;
  void deadline;
  return { done: true, count: 0 };
};
