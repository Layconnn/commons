"use client";

import type { TaskStatusValue } from "@repo/validators/task";

// A task's status as a listbox menu (work FRD, FR-6; NFR-5): the label and
// its icon, never colour alone; S opens it on a focused row.
//
// Cross-row stub (row 1): row 2 replaces the body. Until then it renders nothing.
export type StatusMenuProps = {
  status: TaskStatusValue;
  onChange: (status: TaskStatusValue) => void;
  disabled?: boolean;
  // Names the task for assistive technology: "Status of COM-42".
  label?: string;
};

export function StatusMenu({ status, onChange, disabled, label }: StatusMenuProps) {
  void status;
  void onChange;
  void disabled;
  void label;
  return null;
}
