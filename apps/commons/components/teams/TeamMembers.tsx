"use client";

import { useState } from "react";

import type { TeamView } from "@repo/validators/enterprise";
import { EmptyState } from "@/components/common/StateNotice";
import { Modal } from "@/components/common/Modal";
import { UserAvatar } from "@/components/common/UserAvatar";
import { Button } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";
import { useAuth } from "@/hooks/useAuth";
import { teamError, useTeamActions } from "@/hooks/useTeams";
import { peopleCount } from "@/lib/enterprise/team-handles";

import { PeoplePicker, type TeamPerson } from "./PeoplePicker";

function AddPeople({ team, onClose }: { team: TeamView; onClose: () => void }) {
  const { addMembers } = useTeamActions(team.workspaceId);
  const [people, setPeople] = useState<TeamPerson[]>([]);
  const error = teamError(addMembers.error, "Could not add people. Please try again.");
  return <Modal title={`Add people to ${team.name}`} description={team.channels.length ? "They also join the team's channels." : undefined} onClose={onClose} busy={addMembers.isPending}>
    <PeoplePicker workspaceId={team.workspaceId} chosen={people} onChange={(next) => { addMembers.reset(); setPeople(next); }} memberIds={team.members.map((member) => member.userId)} disabled={addMembers.isPending} />
    {error ? <p role="alert" className="mt-3 text-sm text-danger">{error}</p> : null}
    <div className="mt-4 flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
      <Button variant="ghost" onClick={onClose} disabled={addMembers.isPending}>Cancel</Button>
      <Button variant="primary" disabled={!people.length || addMembers.isPending}
        onClick={() => addMembers.mutate({ teamId: team.id, userIds: people.map((person) => person.id) }, { onSuccess: onClose })}>
        {addMembers.isPending ? "Adding..." : people.length ? `Add ${peopleCount(people.length)}` : "Add"}
      </Button>
    </div>
  </Modal>;
}

// A team's people, leads first (H7 F2.2, FR-8). Managers and the team's leads
// add, remove and make leads; an archived team keeps its people as they were.
export function TeamMembers({ team }: { team: TeamView }) {
  const { user } = useAuth();
  const { removeMember, setLead } = useTeamActions(team.workspaceId);
  const [adding, setAdding] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const canChange = team.canManageMembers && !team.archived;
  const busy = removeMember.isPending || setLead.isPending;
  const error = teamError(removeMember.error ?? setLead.error, "Could not save. Please try again.");
  const act = (run: () => void) => { removeMember.reset(); setLead.reset(); run(); };
  return <div className="min-w-0">
    <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
      <p className="m-0 text-sm text-text-secondary">{peopleCount(team.memberCount)}</p>
      {canChange ? <Button onClick={() => setAdding(true)}>Add people</Button> : null}
    </div>
    {error ? <p role="alert" className="mt-3 text-sm text-danger">{error}</p> : null}
    {team.members.length ? <ul aria-label="Team members" className="m-0 mt-3 list-none rounded-sm border border-border-subtle bg-surface p-0">
      {team.members.map((member) => <li key={member.userId} className="flex min-h-14 min-w-0 flex-wrap items-center gap-x-3 gap-y-2 border-t border-border-subtle px-4 py-2.5 first:border-t-0">
        <UserAvatar name={member.label} photo={member.avatarKey} className="size-8" />
        <span className="min-w-0 flex-[1_1_9rem]">
          <span className="flex min-w-0 items-center gap-2"><span className="truncate text-sm font-medium text-text-primary">{member.label}{member.userId === user?.id ? " (you)" : ""}</span>{member.isLead ? <StatusPill tone="decided">Lead</StatusPill> : null}</span>
          <span className="block truncate text-xs text-text-muted">@{member.username}</span>
        </span>
        {canChange ? <span className="ml-auto flex shrink-0 gap-1.5">
          {confirming === member.userId ? <>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>Keep</Button>
            <Button size="sm" variant="danger" disabled={busy} aria-label={`Remove ${member.label}, confirm`}
              onClick={() => act(() => removeMember.mutate({ teamId: team.id, userId: member.userId }, { onSettled: () => setConfirming(null) }))}>{removeMember.isPending ? "Removing..." : "Remove"}</Button>
          </> : <>
            <Button size="sm" variant="ghost" disabled={busy} aria-label={member.isLead ? `Remove as lead: ${member.label}` : `Make lead: ${member.label}`}
              onClick={() => act(() => setLead.mutate({ teamId: team.id, userId: member.userId, lead: !member.isLead }))}>{member.isLead ? "Remove as lead" : "Make lead"}</Button>
            <Button size="sm" variant="ghost" disabled={busy} aria-label={`Remove ${member.label}`} onClick={() => act(() => setConfirming(member.userId))}>Remove</Button>
          </>}
        </span> : null}
      </li>)}
    </ul> : <div className="mt-3"><EmptyState title="Nobody is in this team yet." description={canChange ? "Add people so the team can be mentioned." : undefined} /></div>}
    {adding ? <AddPeople team={team} onClose={() => setAdding(false)} /> : null}
  </div>;
}
