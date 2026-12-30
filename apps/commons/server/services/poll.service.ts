import type { Tx } from "./decision-record";

// Polls (real time TDD, APIs; FRD FR-35 to FR-40).
//
// Cross-row stub (row 1): row 6 replaces the bodies. closeDue returns without
// work until then, so the due runner (row 7) can call it safely.
export const pollService = {
  // Closes a poll whose closing time has passed, once (NFR-6): writes
  // POLL_CLOSED (outside private conversations) and notifies the creator.
  // Returns whether this call closed it.
  async closeDue(tx: Tx, pollId: string, now: Date): Promise<boolean> {
    void tx; void pollId; void now;
    return false;
  },
};
