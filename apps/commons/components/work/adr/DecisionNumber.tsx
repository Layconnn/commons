"use client";

// "Decision 7" by a decision's title (work FRD, F16.1, FR-71).
//
// Cross-row stub (row 1): row 10 replaces the body. Until then it renders nothing.
export type DecisionNumberProps = { number: number | null };

export function DecisionNumber({ number }: DecisionNumberProps) {
  void number;
  return null;
}
