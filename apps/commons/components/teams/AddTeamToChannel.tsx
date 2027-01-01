"use client";

import { UsersRound, X } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";

import { useViewerIsGuest } from "@/components/guests/GuestContext";
import { Button } from "@/components/ui/Button";
import { teamError, useTeamActions, useTeams } from "@/hooks/useTeams";
import { peopleCount } from "@/lib/enterprise/team-handles";
import { trpc } from "@/lib/trpc/api-client";

// The teams in a channel, with "Add a team" for its stewards (H7 FR-11).
// People who join a team here later join the channel too, and the people it
// brought in leave with it.
export function AddTeamToChannel({ workspaceId, conversationId, canManage }: {
  workspaceId: string;
  conversationId: string;
  canManage: boolean;
}) {
  const id = useId();
  const teams = useTeams(workspaceId);
  const inChannel = trpc.team.inChannel.useQuery({ workspaceId, conversationId }, { enabled: !useViewerIsGuest(), retry: false });
  const { addToChannel, removeFromChannel } = useTeamActions(workspaceId);
  const [chosen, setChosen] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);
  const linked = inChannel.data ?? [];
  const available = (teams.data ?? []).filter((team) => !linked.some((item) => item.id === team.id));
  const adding = canManage && available.length > 0;
  if (!linked.length && !adding) return null;
  const busy = addToChannel.isPending || removeFromChannel.isPending;
  const error = teamError(addToChannel.error ?? removeFromChannel.error, "Could not change the teams. Please try again.");
  const added = addToChannel.data;
  return <section aria-labelledby={`${id}-title`} className="mb-4 rounded-sm border border-border-subtle p-3">
    <h3 id={`${id}-title`} className="m-0 text-xs font-medium text-text-muted">Teams in this channel</h3>
    {linked.length ? <ul aria-labelledby={`${id}-title`} className="m-0 mt-2 flex list-none flex-col gap-1 p-0">
      {linked.map((team) => <li key={team.id} className="flex min-h-9 min-w-0 flex-wrap items-center gap-2 text-sm">
        <UsersRound size={15} aria-hidden="true" className="shrink-0 text-text-muted" />
        <Link href={`/workspace/${workspaceId}/teams/${team.handle}`} className="min-w-0 truncate font-medium text-text-primary underline-offset-4 hover:underline">@{team.handle}</Link>
        <span className="text-xs text-text-muted">{peopleCount(team.memberCount)}{team.archived ? " · Archived" : ""}</span>
        {canManage ? confirming === team.id
          ? <span className="ml-auto flex items-center gap-1.5">
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>Keep</Button>
            <Button size="sm" variant="danger" disabled={busy} aria-label={`Remove @${team.handle}, confirm`}
              onClick={() => { addToChannel.reset(); removeFromChannel.mutate({ teamId: team.id, conversationId }, { onSettled: () => setConfirming(null) }); }}>
              {removeFromChannel.isPending ? "Removing..." : "Remove"}
            </Button>
          </span>
          : <button type="button" aria-label={`Remove @${team.handle} from this channel`} onClick={() => { removeFromChannel.reset(); setConfirming(team.id); }}
            className="ml-auto grid size-9 place-items-center pointer-coarse:size-11 rounded-sm text-text-muted hover:bg-surface-hover hover:text-text-primary"><X size={15} aria-hidden="true" /></button>
          : null}
      </li>)}
    </ul> : null}
    {confirming ? <p className="m-0 mt-2 text-xs leading-5 text-text-muted">People who joined only through this team will leave the channel.</p> : null}
    {adding ? <div className="mt-2 flex min-w-0 gap-2">
      <label htmlFor={`${id}-team`} className="sr-only">Team to add</label>
      <select id={`${id}-team`} value={chosen} disabled={busy} onChange={(event) => { addToChannel.reset(); setChosen(event.target.value); }}
        className="min-h-9 w-full min-w-0 rounded-sm border border-control-border bg-surface px-2.5 text-sm pointer-coarse:min-h-11 text-text-primary">
        <option value="">Choose a team</option>
        {available.map((team) => <option key={team.id} value={team.id}>@{team.handle} · {peopleCount(team.memberCount)}</option>)}
      </select>
      <Button disabled={!chosen || busy} onClick={() => { removeFromChannel.reset(); addToChannel.mutate({ teamId: chosen, conversationId }, { onSuccess: () => setChosen("") }); }}>
        {addToChannel.isPending ? "Adding..." : "Add a team"}
      </Button>
    </div> : null}
    <p role="status" className={added ? "m-0 mt-2 text-xs text-text-secondary" : "sr-only"}>{added ? (added.added ? `Team added. ${peopleCount(added.added)} joined.` : "Team added. Everyone was already here.") : ""}</p>
    {error ? <p role="alert" className="m-0 mt-2 text-xs text-danger">{error}</p> : null}
  </section>;
}
