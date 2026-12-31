"use client";

import type { Ref } from "react";

import type { TaskPriorityValue } from "@repo/validators/task";
import { PRIORITY_LABELS } from "@/lib/work/labels";
import { PRIORITY_ORDER } from "@/lib/work/statuses";

import { ListboxMenu, type ListboxMenuHandle } from "./ListboxMenu";
import { PriorityIcon } from "./TaskIcons";

// A task's priority (work FRD, FR-3, FR-6): Urgent to Low, then "No
// priority"; P opens it on a focused row.
const OPTIONS = PRIORITY_ORDER.map((priority) => ({ value: priority, label: PRIORITY_LABELS[priority], icon: <PriorityIcon priority={priority} /> }));

export function PriorityMenu({ priority, onChange, disabled, label = "Priority", variant = "chip", iconOnly = false, menuRef }: {
  priority: TaskPriorityValue;
  onChange: (priority: TaskPriorityValue) => void;
  disabled?: boolean;
  label?: string;
  variant?: "chip" | "field" | "ghost";
  iconOnly?: boolean;
  menuRef?: Ref<ListboxMenuHandle>;
}) {
  return <ListboxMenu<TaskPriorityValue>
    label={`${label}: ${PRIORITY_LABELS[priority]}`}
    value={priority}
    options={OPTIONS}
    onChange={onChange}
    disabled={disabled}
    variant={variant}
    menuRef={menuRef}
    trigger={<><PriorityIcon priority={priority} />{iconOnly ? null : <span className="truncate">{PRIORITY_LABELS[priority]}</span>}</>}
  />;
}
