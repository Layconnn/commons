"use client";

import { UsersRound } from "lucide-react";
import { useId } from "react";

import { useDecisionDetailsActions } from "@/hooks/useDecisionDetails";
import { teamError, useTeamById, useTeams } from "@/hooks/useTeams";

import { TeamChip } from "./TeamChip";

// A decision's owning team in its Details (H7 FR-12): the chip, and a select
// for stewards. Each change is a revision, like the other details
// (decisionDetails.setTeam). Hidden while the workspace has no teams.
export function DecisionTeamField({ workspaceId, decisionId, version, teamId, editable }: {
  workspaceId: string;
  decisionId: string;
  version: number;
  teamId: string | null;
  editable: boolean;
}) {
  const id = useId();
  const teams = useTeams(workspaceId);
  const current = useTeamById(workspaceId, teamId);
  const { setTeam } = useDecisionDetailsActions(workspaceId, decisionId);
  const options = teams.data ?? [];
  if (!options.length && !teamId) return null;
  const error = teamError(setTeam.error, "Could not save. Please try again.");
  return <div role="group" aria-labelledby={`${id}-label`} className="min-w-0 rounded-sm border border-border-subtle bg-surface p-4">
    <h3 id={`${id}-label`} className="text-xs font-medium text-text-muted">Team</h3>
    <div className="mt-1.5 min-w-0 text-sm text-text-primary">
      {teamId ? <TeamChip workspaceId={workspaceId} teamId={teamId} />
        : <p className="flex items-center gap-2 text-text-muted"><UsersRound size={15} aria-hidden="true" />No team</p>}
      {editable ? <>
        <label htmlFor={`${id}-select`} className="sr-only">Choose the team that owns this decision</label>
        <select id={`${id}-select`} value={teamId ?? ""} disabled={setTeam.isPending} aria-describedby={error ? `${id}-error` : undefined}
          onChange={(event) => setTeam.mutate({ workspaceId, decisionId, expectedVersion: version, teamId: event.target.value || null })}
          className="mt-3 min-h-10 w-full min-w-0 rounded-sm border pointer-coarse:min-h-11 border-control-border bg-surface pl-3 text-sm text-text-primary disabled:opacity-60">
          <option value="">No team</option>
          {teamId && !options.some((team) => team.id === teamId) ? <option value={teamId}>{current ? `${current.name} (archived)` : "A team"}</option> : null}
          {options.map((team) => <option key={team.id} value={team.id}>{team.name} (@{team.handle})</option>)}
        </select>
      </> : null}
      {error ? <p id={`${id}-error`} role="alert" className="mt-2 text-xs text-danger">{error}</p> : null}
    </div>
  </div>;
}
