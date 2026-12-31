"use client";

// Cycles in workspace settings (work FRD, F10.1, FR-38, FR-46): length,
// start day, time zone and roll-over; managers only.
//
// Cross-row stub (row 1): row 6 replaces the body. Until then it renders nothing.
export type CycleSettingsProps = { workspaceId: string; canManage: boolean };

export function CycleSettings({ workspaceId, canManage }: CycleSettingsProps) {
  void workspaceId;
  void canManage;
  return null;
}
