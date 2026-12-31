"use client";

// The record's Checks panel (H6 FRD, F8, FR-40, FR-42): verdicts with Link
// and Dismiss, "Not checked" or "Checked before the last edit" with Check
// again, and Similar decisions without AI. Its section id is "checks"
// (the DECISION_CONFLICT notification links to #checks).
// Row 1 stub with the final props: renders nothing. Row 6 fills it.
export function DecisionChecks({ workspaceId, decisionId }: { workspaceId: string; decisionId: string }) {
  void workspaceId;
  void decisionId;
  return null;
}
