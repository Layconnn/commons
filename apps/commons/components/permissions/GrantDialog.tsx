"use client";

import { useId, useState, type FormEvent } from "react";

import type { CapabilityRow, PermissionsMatrix } from "@repo/validators/enterprise";

import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { CAPABILITY_BY_KEY } from "@/lib/enterprise/capabilities";
import { permissionError, usePeople, usePermissionActions } from "./usePermissions";

const field = "mt-1.5 min-h-10 w-full pointer-coarse:min-h-11 rounded-sm border border-control-border bg-surface px-3 text-sm text-text-primary disabled:opacity-60";
const radio = "mt-0.5 size-4 accent-[var(--color-brand-action)]";
const option = (checked: boolean) => `flex min-h-11 cursor-pointer items-start gap-3 rounded-sm border px-3 py-2.5 hover:bg-surface-hover ${checked ? "border-brand-link bg-callout" : "border-border"}`;

// Add grant (H7 FRD, F3.1, FR-16): a capability for a team or a person beyond
// their role. A team's grant to finalize decisions can be limited to the
// decisions that team owns.
export function GrantDialog({ workspaceId, row, teams, onClose, onGranted }: {
  workspaceId: string;
  row: CapabilityRow;
  teams: PermissionsMatrix["teams"];
  onClose: () => void;
  onGranted: () => void;
}) {
  const ids = { kind: useId(), team: useId(), person: useId(), scope: useId(), problem: useId() };
  const { addGrant } = usePermissionActions(workspaceId);
  const { people, loading, failed } = usePeople(workspaceId);
  const takesTeams = row.grantable === "teams+people";
  const scoped = Boolean(CAPABILITY_BY_KEY[row.capability].teamScope);
  const [kind, setKind] = useState<"team" | "person">(takesTeams && teams.length ? "team" : "person");
  const [teamId, setTeamId] = useState("");
  const [userId, setUserId] = useState("");
  const [scope, setScope] = useState<"ALL" | "TEAM_OWN">("TEAM_OWN");
  const [missing, setMissing] = useState(false);

  // Whoever already holds it through a grant that covers this one is left out; owners hold everything.
  const covered = new Set(row.grants.filter((grant) => grant.scope === "ALL").map((grant) => (grant.target.kind === "team" ? grant.target.teamId : grant.target.userId)));
  const openTeams = teams.filter((team) => !covered.has(team.id));
  const openPeople = people.filter((person) => person.role !== "OWNER" && !covered.has(person.userId));
  const chosen = kind === "team" ? openTeams.some((team) => team.id === teamId) : openPeople.some((person) => person.userId === userId);
  const problem = missing && !chosen ? (kind === "team" ? "Choose a team." : "Choose a person.") : permissionError(addGrant.error);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (addGrant.isPending) return;
    setMissing(!chosen);
    if (!chosen) return;
    addGrant.mutate(kind === "team"
      ? { workspaceId, capability: row.capability, target: { teamId }, scope: scoped ? scope : "ALL" }
      : { workspaceId, capability: row.capability, target: { userId }, scope: "ALL" },
    { onSuccess: () => { onGranted(); onClose(); } });
  };
  const pick = (next: "team" | "person") => { setKind(next); setMissing(false); addGrant.reset(); };

  return <Modal title={`Grant “${row.label}”`} description={`${row.description} A grant adds to what a role allows and applies at once.`} busy={addGrant.isPending} onClose={onClose}>
    <form onSubmit={submit} noValidate className="space-y-5">
      {takesTeams ? <fieldset disabled={addGrant.isPending}>
        <legend className="text-sm font-semibold text-text-primary">Grant to</legend>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {(["team", "person"] as const).map((value) => <label key={value} className={option(kind === value)}>
            <input type="radio" name={ids.kind} value={value} checked={kind === value} onChange={() => pick(value)} className={radio} />
            <span className="text-sm font-semibold text-text-primary">{value === "team" ? "A team" : "A person"}</span>
          </label>)}
        </div>
      </fieldset> : null}

      {kind === "team" ? <div>
        <label htmlFor={ids.team} className="text-sm font-semibold text-text-primary">Team</label>
        <select id={ids.team} value={teamId} disabled={addGrant.isPending || !openTeams.length} aria-describedby={problem ? ids.problem : undefined} aria-invalid={missing && !chosen}
          onChange={(event) => setTeamId(event.target.value)} className={field}>
          <option value="">{openTeams.length ? "Choose a team" : "No teams to choose"}</option>
          {openTeams.map((team) => <option key={team.id} value={team.id}>{team.name} (@{team.handle})</option>)}
        </select>
        {!teams.length ? <p className="m-0 mt-1.5 text-xs leading-5 text-text-muted">This workspace has no active teams yet.</p> : null}
      </div> : <div>
        <label htmlFor={ids.person} className="text-sm font-semibold text-text-primary">Person</label>
        <select id={ids.person} value={userId} disabled={addGrant.isPending || !openPeople.length} aria-describedby={problem ? ids.problem : undefined} aria-invalid={missing && !chosen}
          onChange={(event) => setUserId(event.target.value)} className={field}>
          <option value="">{openPeople.length ? "Choose a person" : loading ? "Loading people…" : "Nobody to choose"}</option>
          {openPeople.map((person) => <option key={person.userId} value={person.userId}>{person.label}</option>)}
        </select>
        {failed ? <p role="alert" className="m-0 mt-1.5 text-xs leading-5 text-danger">Could not load the member list. Close this and try again.</p> : null}
      </div>}

      {kind === "team" && scoped ? <fieldset disabled={addGrant.isPending}>
        <legend className="text-sm font-semibold text-text-primary">Which decisions</legend>
        <div className="mt-2 space-y-2">
          <label className={option(scope === "TEAM_OWN")}>
            <input type="radio" name={ids.scope} value="TEAM_OWN" checked={scope === "TEAM_OWN"} onChange={() => setScope("TEAM_OWN")} className={radio} />
            <span className="min-w-0 text-sm"><span className="block font-semibold text-text-primary">Only the team&rsquo;s own decisions</span><span className="block text-xs leading-5 text-text-muted">Decisions whose owning team is this team.</span></span>
          </label>
          <label className={option(scope === "ALL")}>
            <input type="radio" name={ids.scope} value="ALL" checked={scope === "ALL"} onChange={() => setScope("ALL")} className={radio} />
            <span className="min-w-0 text-sm"><span className="block font-semibold text-text-primary">All decisions</span><span className="block text-xs leading-5 text-text-muted">Every decision in the workspace.</span></span>
          </label>
        </div>
      </fieldset> : null}

      {problem ? <p id={ids.problem} role="alert" className="m-0 text-sm text-danger">{problem}</p> : null}
      <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
        <Button variant="ghost" disabled={addGrant.isPending} onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={addGrant.isPending}>{addGrant.isPending ? "Granting..." : "Grant permission"}</Button>
      </div>
    </form>
  </Modal>;
}
