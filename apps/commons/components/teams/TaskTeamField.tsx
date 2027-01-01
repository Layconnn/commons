"use client";

import { UsersRound } from "lucide-react";
import Link from "next/link";
import { useId } from "react";

import { taskError, useTaskActions } from "@/hooks/useTask";
import { useTeamById, useTeams } from "@/hooks/useTeams";

// A task's owning team in its rail (H7 FR-12), like its project: a link to
// the team and a list to change it. Saved through task.update, which writes
// the task's history. Hidden while the workspace has no teams.
export function TaskTeamField({ workspaceId, taskId, teamId }: {
  workspaceId: string;
  taskId: string;
  teamId: string | null;
}) {
  const id = useId();
  const teams = useTeams(workspaceId);
  const current = useTeamById(workspaceId, teamId);
  const { update } = useTaskActions(workspaceId);
  const options = teams.data ?? [];
  if (!options.length && !teamId) return null;
  const error = taskError(update.error, "That change didn't save. Please try again.");
  return <div className="flex min-w-0 flex-col gap-1.5">
    <div className="flex items-center justify-between gap-2">
      <label htmlFor={`${id}-team`} className="text-xs font-medium text-text-secondary">Team</label>
      {current ? <Link href={`/workspace/${workspaceId}/teams/${current.handle}`} className="inline-flex min-h-6 min-w-0 items-center gap-1 text-xs text-brand-link underline-offset-4 hover:underline">
        <UsersRound size={12} aria-hidden="true" /><span className="truncate">Open team</span>
      </Link> : null}
    </div>
    <select id={`${id}-team`} value={teamId ?? ""} disabled={update.isPending || teams.isLoading} aria-describedby={error ? `${id}-error` : undefined}
      onChange={(event) => update.mutate({ workspaceId, taskId, teamId: event.target.value || null })}
      className="min-h-9 w-full min-w-0 rounded-sm border border-control-border bg-surface px-2.5 text-sm pointer-coarse:min-h-11 text-text-primary disabled:opacity-60">
      <option value="">No team</option>
      {teamId && !options.some((team) => team.id === teamId) ? <option value={teamId}>{current ? `${current.name} (archived)` : "A team"}</option> : null}
      {options.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
    </select>
    {error ? <p id={`${id}-error`} role="alert" className="m-0 text-xs text-danger">{error}</p> : null}
  </div>;
}
