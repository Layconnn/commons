"use client";

// A task's cycle in the rail and form (work FRD, F10.4, FR-40): Current, Next
// or any upcoming cycle.
//
// Cross-row stub (row 1): row 6 replaces the body. Until then it renders nothing.
export type CycleFieldProps = { workspaceId: string; taskId: string; cycleId: string | null };

export function CycleField({ workspaceId, taskId, cycleId }: CycleFieldProps) {
  void workspaceId;
  void taskId;
  void cycleId;
  return null;
}
