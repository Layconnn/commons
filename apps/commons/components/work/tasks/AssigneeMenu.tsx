"use client";

// A task's assignee as a filterable listbox menu of members, with "No one"
// (work FRD, FR-3, FR-6); A opens it on a focused row.
//
// Cross-row stub (row 1): row 2 replaces the body. Until then it renders nothing.
export type AssigneeMenuProps = {
  workspaceId: string;
  assigneeId: string | null;
  onChange: (assigneeId: string | null) => void;
  disabled?: boolean;
  label?: string;
};

export function AssigneeMenu({ workspaceId, assigneeId, onChange, disabled, label }: AssigneeMenuProps) {
  void workspaceId;
  void assigneeId;
  void onChange;
  void disabled;
  void label;
  return null;
}
