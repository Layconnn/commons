"use client";

import type { Ref } from "react";

import { TASK_STATUSES, type TaskStatusValue } from "@repo/validators/task";
import { STATUS_LABELS } from "@/lib/work/labels";

import { ListboxMenu, type ListboxMenuHandle } from "./ListboxMenu";
import { StatusIcon } from "./TaskIcons";

// A task's status as a listbox menu (work FRD, FR-6; NFR-5): the label and
// its icon, never colour alone; S opens it on a focused row.
export type StatusMenuProps = {
  status: TaskStatusValue;
  onChange: (status: TaskStatusValue) => void;
  disabled?: boolean;
  // Names the task for assistive technology: "Status of COM-42".
  label?: string;
  variant?: "chip" | "field" | "ghost";
  // Only the icon shows (dense rows); the words stay in the name.
  iconOnly?: boolean;
  menuRef?: Ref<ListboxMenuHandle>;
};

const OPTIONS = TASK_STATUSES.map((status) => ({ value: status, label: STATUS_LABELS[status], icon: <StatusIcon status={status} /> }));

export function StatusMenu({ status, onChange, disabled, label = "Status", variant = "chip", iconOnly = false, menuRef }: StatusMenuProps) {
  return <ListboxMenu<TaskStatusValue>
    label={`${label}: ${STATUS_LABELS[status]}`}
    value={status}
    options={OPTIONS}
    onChange={onChange}
    disabled={disabled}
    variant={variant}
    menuRef={menuRef}
    trigger={<><StatusIcon status={status} />{iconOnly ? null : <span className="truncate">{STATUS_LABELS[status]}</span>}</>}
  />;
}
