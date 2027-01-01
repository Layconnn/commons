"use client";

import { UsersRound } from "lucide-react";
import { useId } from "react";

import { ListboxMenu } from "@/components/work/tasks/ListboxMenu";
import { useTeamById, useTeams } from "@/hooks/useTeams";

// Filters a list by owning team (H7 FR-12): decisions use a labelled select,
// tasks a listbox menu like their neighbours. Hidden while the workspace has
// no teams.
const ANY = "__any__";
const NO_TEAM = "none";

export function TeamFilter({ workspaceId, value, onChange, variant }: {
  workspaceId: string;
  // A team's id, or "none" for items no team owns.
  value: string | undefined;
  onChange: (team: string | undefined) => void;
  variant: "decisions" | "tasks";
}) {
  const id = useId();
  const teams = useTeams(workspaceId);
  const picked = value && value !== NO_TEAM ? value : null;
  const current = useTeamById(workspaceId, picked);
  const options = [{ value: ANY, label: "Any team", keywords: "" }, { value: NO_TEAM, label: "No team", keywords: "" }, ...(teams.data ?? []).map((team) => ({ value: team.id, label: team.name, keywords: team.handle }))];
  if (!teams.data?.length && !value) return null;
  if (picked && !options.some((option) => option.value === picked)) options.push({ value: picked, label: current ? `${current.name}${current.archived ? " (archived)" : ""}` : "Selected team", keywords: "" });
  if (variant === "tasks") {
    const label = options.find((option) => option.value === (value ?? ANY))?.label ?? "A team";
    return <ListboxMenu<string>
      label={`Team filter: ${label}`}
      value={value ?? ANY}
      options={options}
      filterPlaceholder={options.length > 8 ? "Find a team…" : undefined}
      onChange={(next) => onChange(next === ANY ? undefined : next)}
      highlighted={Boolean(value)}
      trigger={<><UsersRound size={14} aria-hidden="true" className="text-text-muted" /><span className="truncate">{value ? label : "Team"}</span></>}
    />;
  }
  return <div className="flex min-w-0 flex-col gap-1">
    <label htmlFor={id} className="text-xs text-text-secondary">Team</label>
    <select id={id} value={value ?? ANY} onChange={(event) => onChange(event.target.value === ANY ? undefined : event.target.value)}
      className="min-h-9 w-full min-w-0 rounded-sm border border-control-border bg-surface px-2.5 text-sm pointer-coarse:min-h-11 text-text-primary xl:max-w-48">
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  </div>;
}
