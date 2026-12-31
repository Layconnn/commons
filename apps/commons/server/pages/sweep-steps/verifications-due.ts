import type { SweepStep } from "./types";

// Verification due (knowledge FRD, FR-60): pages whose verifiedUntil is today
// or earlier in the owner's time zone and not yet notified for that date get
// one page_verification_due event (dedupe verify:<pageId>:<day>), then
// verificationNotifiedFor is set.
//
// Cross-row stub (row 1): row 10 replaces the body. Until then nobody is told.
export const verificationsDue: SweepStep = async (now, deadline) => {
  void now;
  void deadline;
  return { done: true, count: 0 };
};
