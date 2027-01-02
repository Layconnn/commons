"use client";

import { useId, useState, type FormEvent } from "react";

import type { TeamSummary } from "@repo/validators/enterprise";
import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { teamError, useTeamActions } from "@/hooks/useTeams";
import { TEAM_DESCRIPTION_MAX, TEAM_HANDLE_MAX, TEAM_HANDLE_PATTERN, TEAM_NAME_MAX } from "@/lib/enterprise/limits";
import { suggestTeamHandle } from "@/lib/enterprise/team-handles";

import { PeoplePicker, type TeamPerson } from "./PeoplePicker";

const fieldClasses = "w-full min-w-0 rounded-sm border border-control-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted";

// New team and Edit team (H7 F2.1, FR-7). The handle follows the name until
// it is typed over. People are chosen for a new team only; a team's page
// manages them afterwards.
export function TeamDialog({ workspaceId, team, onClose, onSaved }: {
  workspaceId: string;
  team?: { id: string; name: string; handle: string; description: string | null };
  onClose: () => void;
  onSaved: (team: TeamSummary) => void;
}) {
  const id = useId();
  const { create, update } = useTeamActions(workspaceId);
  const [name, setName] = useState(team?.name ?? "");
  const [typedHandle, setTypedHandle] = useState<string | null>(team?.handle ?? null);
  const [description, setDescription] = useState(team?.description ?? "");
  const [people, setPeople] = useState<TeamPerson[]>([]);
  const [leads, setLeads] = useState<string[]>([]);
  const [problem, setProblem] = useState<{ field: "name" | "handle"; text: string } | null>(null);
  const handle = typedHandle ?? suggestTeamHandle(name);
  const busy = create.isPending || update.isPending;
  const error = teamError(create.error ?? update.error, "Could not save the team. Please try again.");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!name.trim()) { setProblem({ field: "name", text: "Name the team." }); document.getElementById(`${id}-name`)?.focus(); return; }
    if (!TEAM_HANDLE_PATTERN.test(handle)) { setProblem({ field: "handle", text: "Use 2 to 30 letters, numbers, dashes or underscores." }); document.getElementById(`${id}-handle`)?.focus(); return; }
    setProblem(null);
    const fields = { name: name.trim(), handle };
    if (team) update.mutate({ teamId: team.id, ...fields, description: description.trim() || null }, { onSuccess: onSaved });
    else create.mutate({ workspaceId, ...fields, description: description.trim() || undefined, memberIds: people.map((person) => person.id), leadIds: leads }, { onSuccess: onSaved });
  };

  return <Modal title={team ? "Edit team" : "New team"} description={team ? undefined : "A team can be mentioned, added to channels, and own decisions and tasks."} onClose={onClose} busy={busy}>
    <form onSubmit={submit} noValidate className="space-y-4">
      <div>
        <label htmlFor={`${id}-name`} className="block text-sm font-semibold text-text-primary">Name</label>
        <input id={`${id}-name`} value={name} maxLength={TEAM_NAME_MAX} autoComplete="off" placeholder="Platform" onChange={(event) => { setName(event.target.value); setProblem(null); }}
          aria-invalid={problem?.field === "name"} aria-describedby={problem?.field === "name" ? `${id}-problem` : undefined} className={`${fieldClasses} mt-1.5`} />
        {problem?.field === "name" ? <p id={`${id}-problem`} role="alert" className="mt-1.5 text-xs text-danger">{problem.text}</p> : null}
      </div>
      <div>
        <label htmlFor={`${id}-handle`} className="block text-sm font-semibold text-text-primary">Handle</label>
        <div className="mt-1.5 flex min-h-10 items-center rounded-sm border border-control-border bg-surface pl-3 canopy-field-frame">
          <span aria-hidden="true" className="text-sm text-text-muted">@</span>
          <input id={`${id}-handle`} value={handle} maxLength={TEAM_HANDLE_MAX} autoComplete="off" spellCheck={false} placeholder="platform"
            onChange={(event) => { setTypedHandle(event.target.value.toLowerCase().replace(/^@/, "").replace(/\s+/g, "-")); setProblem(null); }}
            aria-invalid={problem?.field === "handle"} aria-describedby={problem?.field === "handle" ? `${id}-problem` : `${id}-handle-hint`}
            className="h-10 w-full min-w-0 bg-transparent px-1 text-sm text-text-primary placeholder:text-text-muted canopy-inset" />
        </div>
        {problem?.field === "handle" ? <p id={`${id}-problem`} role="alert" className="mt-1.5 text-xs text-danger">{problem.text}</p>
          : <p id={`${id}-handle-hint`} className="mt-1.5 text-xs text-text-muted">{team && handle !== team.handle ? `@${team.handle} will stop mentioning this team.` : "How people mention the team."}</p>}
      </div>
      <div>
        <label htmlFor={`${id}-description`} className="block text-sm font-semibold text-text-primary">Description <span className="font-normal text-text-muted">(optional)</span></label>
        <textarea id={`${id}-description`} rows={2} value={description} maxLength={TEAM_DESCRIPTION_MAX} onChange={(event) => setDescription(event.target.value)} className={`${fieldClasses} mt-1.5 resize-y`} />
      </div>
      {!team ? <>
        <PeoplePicker workspaceId={workspaceId} chosen={people} disabled={busy} label="Members"
          onChange={(next) => { setPeople(next); setLeads((current) => current.filter((lead) => next.some((person) => person.id === lead))); }} />
        {people.length ? <fieldset className="m-0 border-0 p-0">
          <legend className="p-0 text-sm font-semibold text-text-primary">Leads <span className="font-normal text-text-muted">(optional)</span></legend>
          <p className="m-0 mt-1 text-xs text-text-muted">Leads can add and remove the team&rsquo;s people.</p>
          <div className="mt-2 flex max-h-32 flex-wrap gap-x-4 gap-y-1 overflow-y-auto">
            {people.map((person) => <label key={person.id} className="inline-flex min-h-8 items-center gap-2 text-sm text-text-primary">
              <input type="checkbox" checked={leads.includes(person.id)} disabled={busy} className="size-4 accent-[var(--color-brand-action)]"
                onChange={(event) => setLeads((current) => event.target.checked ? [...current, person.id] : current.filter((item) => item !== person.id))} />
              {person.label}
            </label>)}
          </div>
        </fieldset> : null}
      </> : null}
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy}>{busy ? "Saving..." : team ? "Save" : "Create team"}</Button>
      </div>
    </form>
  </Modal>;
}
