"use client";

import { UsersRound } from "lucide-react";
import { useId } from "react";

import { ListboxMenu } from "@/components/work/tasks/ListboxMenu";
import { useTeamById, useTeams } from "@/hooks/useTeams";

// Chooses an active team, or none, with its own label (H7 FR-12): a labelled
// select in forms, or a chip that opens a list in the task form's chip row.
// A workspace without teams shows nothing. An archived team already chosen
// stays shown, but cannot be chosen again.
const NONE = "__none__";

export function TeamSelect({ workspaceId, value, onChange, label = "Team", disabled = false, className = "", variant = "field" }: {
  workspaceId: string;
  value: string | null;
  onChange: (teamId: string | null) => void;
  label?: string;
  disabled?: boolean;
  className?: string;
  variant?: "field" | "chip";
}) {
  const id = useId();
  const teams = useTeams(workspaceId);
  const current = useTeamById(workspaceId, value);
  const options = teams.data ?? [];
  if (!options.length && !value) return null;
  const unlisted = value && !options.some((team) => team.id === value);
  const shown = current ? `${current.name}${current.archived ? " (archived)" : ""}` : "A team";
  if (variant === "chip") {
    const name = value ? shown : "No team";
    return <ListboxMenu<string>
      label={`${label}: ${name}`}
      value={value ?? NONE}
      options={[{ value: NONE, label: "No team" }, ...options.map((team) => ({ value: team.id, label: team.name, hint: `@${team.handle}`, keywords: team.handle }))]}
      filterPlaceholder={options.length > 8 ? "Find a team…" : undefined}
      onChange={(next) => onChange(next === NONE ? null : next)}
      disabled={disabled}
      trigger={<><UsersRound size={14} aria-hidden="true" className="shrink-0 text-text-muted" /><span className="truncate">{value ? shown : label}</span></>}
    />;
  }
  return <div className={`min-w-0 ${className}`}>
    <label htmlFor={id} className="block text-sm font-semibold text-text-primary">{label} <span className="font-normal text-text-muted">(optional)</span></label>
    <select id={id} value={value ?? ""} disabled={disabled} onChange={(event) => onChange(event.target.value || null)}
      className="mt-1.5 min-h-10 w-full min-w-0 rounded-sm border pointer-coarse:min-h-11 border-control-border bg-surface pl-3 text-sm text-text-primary disabled:opacity-60">
      <option value="">No team</option>
      {unlisted ? <option value={value}>{shown}</option> : null}
      {options.map((team) => <option key={team.id} value={team.id}>{team.name} (@{team.handle})</option>)}
    </select>
  </div>;
}
