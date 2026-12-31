import type { WorkSweepStep } from "./types";

// Cycles run themselves (work FRD, FR-39, FR-41, FR-42): for each workspace
// with cycles on, under its advisory lock, complete cycles whose end has
// passed (frozen report, roll-over, CYCLE_COMPLETED, CYCLE_ENDED work event),
// start the next, keep two upcoming, and take the day's snapshot.
//
// Cross-row stub (row 1): row 6 replaces the body. Until then nothing runs.
export const runCycles: WorkSweepStep = async (now, deadline) => {
  void now;
  void deadline;
  return { done: true, count: 0 };
};
