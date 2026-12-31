import type { SweepStep } from "./types";

// Purges pages trashed more than TRASH_DAYS ago, 50 at a time, with their
// descendants, updates, versions, comments and attachments (knowledge FRD,
// FR-9; attachments go through the DeletedFile trigger).
//
// Cross-row stub (row 1): row 2 replaces the body. Until then nothing is purged.
export const purgeTrash: SweepStep = async (now, deadline) => {
  void now;
  void deadline;
  return { done: true, count: 0 };
};
