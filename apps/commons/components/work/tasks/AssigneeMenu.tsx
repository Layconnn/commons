"use client";

import { UserRound } from "lucide-react";
import { useMemo, type Ref } from "react";

import { UserAvatar } from "@/components/common/UserAvatar";
import { useMemberOptions, useViewerId } from "@/hooks/useTask";

import { ListboxMenu, type ListboxMenuHandle } from "./ListboxMenu";

// A task's assignee as a filterable listbox menu of members, with "No one"
// (work FRD, FR-3, FR-6); A opens it on a focused row. The viewer comes
// first, marked "Me".
export type AssigneeMenuProps = {
  workspaceId: string;
  assigneeId: string | null;
  onChange: (assigneeId: string | null) => void;
  disabled?: boolean;
  label?: string;
  variant?: "chip" | "field" | "ghost";
  // The name the task already knows (a former member keeps theirs).
  currentLabel?: string | null;
  iconOnly?: boolean;
  menuRef?: Ref<ListboxMenuHandle>;
};

const NOBODY = "__nobody__";

export function AssigneeMenu({ workspaceId, assigneeId, onChange, disabled, label = "Assignee", variant = "chip", currentLabel, iconOnly = false, menuRef }: AssigneeMenuProps) {
  const members = useMemberOptions(workspaceId);
  const viewerId = useViewerId();
  const people = useMemo(() => (members.data?.items ?? []).map((member) => ({
    id: member.userId,
    label: member.user.name?.trim() || member.user.username,
    username: member.user.username,
    avatarKey: member.user.avatarKey ?? null,
  })).sort((a, b) => Number(b.id === viewerId) - Number(a.id === viewerId) || a.label.localeCompare(b.label)), [members.data, viewerId]);
  const options = useMemo(() => [
    { value: NOBODY, label: "No one", icon: <UserRound size={14} />, keywords: "none unassigned nobody" },
    ...people.map((person) => ({
      value: person.id,
      label: person.label,
      keywords: `${person.username}${person.id === viewerId ? " me" : ""}`,
      hint: person.id === viewerId ? "Me" : undefined,
      icon: <UserAvatar name={person.label} photo={person.avatarKey} className="size-4 text-[8px]" />,
    })),
  ], [people, viewerId]);
  const current = assigneeId ? people.find((person) => person.id === assigneeId) : undefined;
  const name = assigneeId ? current?.label ?? currentLabel ?? "A member" : "No one";
  return <ListboxMenu<string>
    label={`${label}: ${name}`}
    value={assigneeId ?? NOBODY}
    options={options}
    onChange={(next) => onChange(next === NOBODY ? null : next)}
    disabled={disabled}
    variant={variant}
    menuRef={menuRef}
    filterPlaceholder="Assign to…"
    emptyText="No member matches"
    trigger={<>
      {assigneeId ? <UserAvatar name={name} photo={current?.avatarKey} className="size-5 text-[9px]" textless /> : <UserRound size={14} aria-hidden="true" className="shrink-0 text-text-muted" />}
      {iconOnly ? null : <span className="truncate">{name}</span>}
    </>}
  />;
}
