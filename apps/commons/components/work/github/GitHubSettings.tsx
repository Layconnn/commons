"use client";

// Workspace settings, GitHub (work FRD, F12, FR-47 to FR-49, FR-59): not set
// up, Connect GitHub, connections, comments and Disconnect.
//
// Cross-row stub (row 1): row 7 replaces the body. Until then it renders nothing.
export type GitHubSettingsProps = { workspaceId: string };

export function GitHubSettings({ workspaceId }: GitHubSettingsProps) {
  void workspaceId;
  return null;
}
