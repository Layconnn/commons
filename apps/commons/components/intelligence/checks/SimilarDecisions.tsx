"use client";

// Similar decisions under the question while writing (H6 FRD, F6, FR-36,
// FR-42): up to three, once the question has 12 characters, no AI.
// Row 1 stub with the final props: renders nothing. Row 6 fills it.
export function SimilarDecisions({ workspaceId, question, outcome, excludeId }: {
  workspaceId: string;
  question: string;
  outcome?: string;
  // The decision being edited.
  excludeId?: string;
}) {
  void workspaceId;
  void question;
  void outcome;
  void excludeId;
  return null;
}
