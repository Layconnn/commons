"use client";

// Chooses an active team, or none, with its own label (H7 FR-12). Row 2
// replaces this body.
export function TeamSelect({ workspaceId, value, onChange, label, disabled, className }: {
  workspaceId: string;
  value: string | null;
  onChange: (teamId: string | null) => void;
  label?: string;
  disabled?: boolean;
  className?: string;
}) {
  void workspaceId; void value; void onChange; void label; void disabled; void className;
  return null;
}
