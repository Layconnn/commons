"use client";

// The sidebar's Pages and Private sections (knowledge FRD, FR-2): the ARIA
// tree with lazy children, drag to move, "New page", and expand state per device.
//
// Cross-row stub (row 1): row 2 replaces the body. Until then it renders nothing.
export type PagesNavProps = { workspaceId?: string; collapsed?: boolean; onNavigate?: () => void };

export function PagesNav({ workspaceId, collapsed, onNavigate }: PagesNavProps) {
  void workspaceId;
  void collapsed;
  void onNavigate;
  return null;
}
