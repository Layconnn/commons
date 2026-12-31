"use client";

// "Turn the follow-ups into tasks?" (work FRD, F5.3, FR-20): for the finalizer
// and the owner of a decision with follow-up lines and no tasks, until they
// create tasks or choose "Not now".
//
// Cross-row stub (row 1): row 4 replaces the body. Until then it renders nothing.
export type FollowUpBannerProps = { workspaceId: string; decisionId: string };

export function FollowUpBanner({ workspaceId, decisionId }: FollowUpBannerProps) {
  void workspaceId;
  void decisionId;
  return null;
}
