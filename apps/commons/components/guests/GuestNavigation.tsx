"use client";

// A guest's navigation in a workspace (H7 F4.3): Shared with you, their
// channels and nothing else. WorkspaceNavigation shows it in place of the
// workspace sections when the viewer is a guest. Row 4 replaces this body.
export function GuestNavigation({ workspaceId, workspaceName, collapsed, onNavigate }: {
  workspaceId: string;
  workspaceName?: string;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  void workspaceId; void workspaceName; void collapsed; void onNavigate;
  return null;
}
