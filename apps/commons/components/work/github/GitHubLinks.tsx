"use client";

// Linked pull requests, issues and commits of a task or a decision, with
// state and author, and Add link (work FRD, F3.3, F13, FR-52 to FR-54,
// FR-60).
//
// Cross-row stub (row 1): row 7 replaces the body. Until then it renders nothing.
export type GitHubLinksProps = { workspaceId: string; target: { taskId: string } | { decisionId: string } };

export function GitHubLinks({ workspaceId, target }: GitHubLinksProps) {
  void workspaceId;
  void target;
  return null;
}
