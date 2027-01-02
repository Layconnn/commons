"use client";

import { Crown, MessageCircle, UserMinus } from "lucide-react";
import { useState } from "react";

import type { TeamView } from "@repo/validators/enterprise";
import { ActionModal } from "@/components/common/ActionModal";
import { EmptyState } from "@/components/common/StateNotice";
import { Modal } from "@/components/common/Modal";
import { UserAvatar } from "@/components/common/UserAvatar";
import { directError, useOpenDirect } from "@/components/direct/useDirect";
import { Button } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";
import { DataTable, RowTitle } from "@/components/ui/DataTable";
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
    <div className="mt-4 flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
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
  const [dialog, setDialog] = useState<{ kind: "lead" | "remove"; userId: string } | null>(null);
  const message = useOpenDirect(team.workspaceId);
  const messageError = directError(message.error, "Could not open the conversation.");
  const canChange = team.canManageMembers && !team.archived;
  // Follows the list, so someone who leaves closes their dialog.
  const current = canChange ? team.members.find((member) => member.userId === dialog?.userId) : undefined;
  const open = (kind: "lead" | "remove", userId: string) => { removeMember.reset(); setLead.reset(); setDialog({ kind, userId }); };
  const close = () => setDialog(null);
  return <div className="min-w-0">
    <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
      <p className="m-0 text-sm text-text-secondary">{peopleCount(team.memberCount)}</p>
      {canChange ? <Button onClick={() => setAdding(true)}>Add people</Button> : null}
    </div>
    {messageError ? <p role="alert" className="mt-3 text-sm text-danger">{messageError}</p> : null}
    {team.members.length ? <div className="mt-3"><DataTable
      label="Team members"
      rows={team.members}
      rowKey={(member) => member.userId}
      rowName={(member) => member.label}
      columns={[
        { key: "member", header: "Member", cell: (member) => <RowTitle icon={<UserAvatar name={member.label} photo={member.avatarKey} className="size-8" />} note={`@${member.username}`}>{member.label}{member.userId === user?.id ? " (you)" : ""}</RowTitle> },
        { key: "username", header: "Username", from: "details", cell: (member) => `@${member.username}` },
        { key: "lead", header: "Role", width: "w-24", cell: (member) => member.isLead ? <StatusPill tone="decided">Lead</StatusPill> : "Member" },
        { key: "added", header: "Added", width: "w-32", from: "lg", cell: (member) => new Date(member.addedAt).toLocaleDateString("en", { month: "short", day: "numeric", year: "numeric" }) },
      ]}
      button={(member) => member.userId === user?.id ? null : { key: "message", label: "Message", icon: MessageCircle, disabled: message.isPending, onSelect: () => message.open([member.userId]) }}
      actions={(member) => canChange ? [
        { key: "lead", label: member.isLead ? "Remove as lead" : "Make lead", icon: Crown, onSelect: () => open("lead", member.userId) },
        { key: "remove", label: "Remove from team", icon: UserMinus, danger: true, onSelect: () => open("remove", member.userId) },
      ] : []}
    /></div> : <div className="mt-3"><EmptyState title="Nobody is in this team yet." description={canChange ? "Add people so the team can be mentioned." : undefined} /></div>}
    {current && dialog?.kind === "lead" ? <ActionModal title={current.isLead ? `Remove ${current.label} as a lead?` : `Make ${current.label} a lead?`}
      description={current.isLead ? `They stay in ${team.name}, but no longer add or remove its people.` : `Leads can add and remove people in ${team.name} and choose its leads.`}
      confirmLabel={current.isLead ? "Remove as lead" : "Make lead"} busy={setLead.isPending} error={teamError(setLead.error, "Could not save. Please try again.")} onClose={close}
      onConfirm={() => setLead.mutate({ teamId: team.id, userId: current.userId, lead: !current.isLead }, { onSuccess: close })} /> : null}
    {current && dialog?.kind === "remove" ? <ActionModal title={`Remove ${current.label} from ${team.name}?`} description="They also leave the channels they joined only through this team."
      confirmLabel="Remove from team" busyLabel="Removing…" danger busy={removeMember.isPending} error={teamError(removeMember.error, "Could not save. Please try again.")} onClose={close}
      onConfirm={() => removeMember.mutate({ teamId: team.id, userId: current.userId }, { onSuccess: close })} /> : null}
    {adding ? <AddPeople team={team} onClose={() => setAdding(false)} /> : null}
  </div>;
}
