import type { SweepStep } from "./types";

// Version retention (knowledge FRD, FR-43): all automatic versions from the
// last 24 hours, the latest per day for 30 days and the latest per week after
// that, plus every named and "Before restore" version, at most 300 per page.
//
// Cross-row stub (row 1): row 7 replaces the body. Until then every version is kept.
export const thinVersions: SweepStep = async (now, deadline) => {
  void now;
  void deadline;
  return { done: true, count: 0 };
};
