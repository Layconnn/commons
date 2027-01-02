"use client";

import { CalendarDays } from "lucide-react";
import { useId, type Ref } from "react";

import { dueState, formatDue, localToday } from "@/lib/pages/meeting";

import { ListboxMenu, type ListboxMenuHandle } from "./ListboxMenu";

// A task's due date (work FRD, FR-3, FR-6): quick picks and a date field; D
// opens it on a focused row. Days travel as YYYY-MM-DD, stored at 00:00 UTC.
type Pick = "none" | "today" | "tomorrow" | "week" | "nextWeek";

const DAY_MS = 24 * 60 * 60 * 1000;
const iso = (date: Date) => date.toISOString().slice(0, 10);

export function dueText(dueOn: Date | string | null, today = localToday()): string {
  if (!dueOn) return "No due date";
  const days = Math.round((new Date(dueOn).getTime() - today.getTime()) / DAY_MS);
  if (dueState(dueOn, today) === "today") return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  return formatDue(dueOn, today);
}

export function DueDateMenu({ dueOn, onChange, disabled, label = "Due date", variant = "chip", iconOnly = false, menuRef, open = false, align }: {
  dueOn: Date | string | null;
  onChange: (dueOn: string | null) => void;
  disabled?: boolean;
  label?: string;
  variant?: "chip" | "field" | "ghost";
  iconOnly?: boolean;
  menuRef?: Ref<ListboxMenuHandle>;
  // Overdue only counts for open tasks.
  open?: boolean;
  align?: "start" | "end";
}) {
  const id = useId();
  const today = localToday();
  const weekday = today.getUTCDay();
  // This week's Friday (or next week's, from Friday on), and next Monday.
  const friday = new Date(today.getTime() + (((5 - weekday + 7) % 7) || 7) * DAY_MS);
  const monday = new Date(today.getTime() + (((1 - weekday + 7) % 7) || 7) * DAY_MS);
  const picks: Record<Pick, string | null> = { none: null, today: iso(today), tomorrow: iso(new Date(today.getTime() + DAY_MS)), week: iso(friday), nextWeek: iso(monday) };
  const options: { value: Pick; label: string; hint?: string }[] = [
    { value: "today", label: "Today" },
    { value: "tomorrow", label: "Tomorrow" },
    { value: "week", label: "End of the week", hint: formatDue(friday, today) },
    { value: "nextWeek", label: "Next week", hint: formatDue(monday, today) },
    { value: "none", label: "No due date" },
  ];
  const current = dueOn ? iso(new Date(dueOn)) : null;
  const selected = (Object.entries(picks).find(([, value]) => value === current)?.[0] as Pick | undefined) ?? null;
  const overdue = open && dueState(dueOn, today) === "overdue";
  const words = dueText(dueOn, today);
  return <ListboxMenu<Pick>
    label={`${label}: ${words}${overdue ? ", overdue" : ""}`}
    value={selected}
    options={options}
    onChange={(next) => onChange(picks[next])}
    disabled={disabled}
    variant={variant}
    menuRef={menuRef}
    align={align}
    trigger={<>
      <CalendarDays size={14} aria-hidden="true" className={`shrink-0 ${overdue ? "text-danger" : "text-text-muted"}`} />
      {iconOnly ? null : <span className={`truncate ${overdue ? "text-danger" : ""}`}>{words}</span>}
    </>}
    footer={(close) => <label htmlFor={`${id}-date`} className="flex flex-col gap-1 text-xs text-text-secondary">
      Pick a date
      <input
        id={`${id}-date`}
        type="date"
        defaultValue={current ?? ""}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          const value = event.currentTarget.value;
          if (value) { onChange(value); close(); }
        }}
        onBlur={(event) => {
          const value = event.currentTarget.value;
          if (value && value !== current) { onChange(value); close(); }
        }}
        className="min-h-9 rounded-lg border border-control-border bg-surface px-2 text-sm text-text-primary !outline-none focus-visible:border-focus-ring"
      />
    </label>}
  />;
}
