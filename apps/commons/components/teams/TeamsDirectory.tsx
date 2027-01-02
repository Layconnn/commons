"use client";

import { Archive, ArchiveRestore, ArrowUpRight, Pencil, Plus, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";

import type { TeamListItem } from "@repo/validators/enterprise";
import { ActionModal } from "@/components/common/ActionModal";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { AvatarStack } from "@/components/ui/AvatarStack";
import { Button } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";
import { DataTable, RowTitle } from "@/components/ui/DataTable";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useCapabilities } from "@/hooks/useCapabilities";
import { teamError, useTeamActions, useTeams } from "@/hooks/useTeams";
import { peopleCount } from "@/lib/enterprise/team-handles";

import { TeamDialog } from "./TeamDialog";

// The workspace's teams (H7 F2.1, FR-13), on the sidebar's Teams page and on
// Organization → Teams: name, handle, members and leads, archived ones behind
// a filter. Live: team.changed refetches team.list (lib/live/rules.ts).
type Shown = "active" | "archived";

const ARCHIVING = "An archived team keeps its decisions, tasks and history. It can’t be mentioned or added to channels, and its permissions stop until you restore it.";

// Asks before a team is archived or restored, here and on its page.
export function ArchiveTeamDialog({ workspaceId, team, onClose }: { workspaceId: string; team: { id: string; name: string; archived: boolean }; onClose: () => void }) {
  const { setArchived } = useTeamActions(workspaceId);
  // Kept from when it opened: the team's live state changes before this closes.
  const [archive] = useState(!team.archived);
  return <ActionModal title={`${archive ? "Archive" : "Restore"} ${team.name}?`} description={archive ? ARCHIVING : "It can be mentioned and added to channels again, and its permissions apply again."}
    confirmLabel={archive ? "Archive team" : "Restore team"} busyLabel={archive ? "Archiving…" : "Restoring…"} danger={archive}
    busy={setArchived.isPending} error={teamError(setArchived.error, "Could not save. Please try again.")} onClose={onClose}
    onConfirm={() => setArchived.mutate({ teamId: team.id, archived: archive }, { onSuccess: onClose })} />;
}

export function TeamsDirectory({ workspaceId }: { workspaceId: string }) {
  const id = useId();
  const router = useRouter();
  const { can } = useCapabilities(workspaceId);
  const [shown, setShown] = useState<Shown>("active");
  const [text, setText] = useState("");
  const [creating, setCreating] = useState(false);
  const [dialog, setDialog] = useState<{ kind: "edit" | "archive"; id: string } | null>(null);
  const close = () => setDialog(null);
  const teams = useTeams(workspaceId, { archived: shown === "archived" });
  const query = text.trim().replace(/^@/, "").toLowerCase();
  const all = teams.data ?? [];
  const list = all.filter((team) => !query || team.name.toLowerCase().includes(query) || team.handle.includes(query));
  const current = all.find((team) => team.id === dialog?.id);
  const path = (team: TeamListItem) => `/workspace/${workspaceId}/teams/${team.handle}`;
  const create = can("MANAGE_TEAMS") ? <Button variant="primary" icon={<Plus size={15} aria-hidden="true" />} onClick={() => setCreating(true)}>New team</Button> : null;

  return <div className="min-w-0">
    <div className="flex min-w-0 flex-wrap items-center gap-3">
      <label className="inline-flex min-h-9 min-w-0 flex-[1_1_12rem] items-center gap-2 rounded-sm border border-control-border bg-surface pl-2.5 canopy-field-frame sm:max-w-xs">
        <span className="sr-only">Find a team</span>
        <Search size={14} aria-hidden="true" className="shrink-0 text-text-muted" />
        <input type="search" value={text} maxLength={60} onChange={(event) => setText(event.target.value)} placeholder="Find a team" className="min-h-9 w-full min-w-0 rounded-sm bg-transparent pr-2.5 text-sm text-text-primary placeholder:text-text-muted canopy-inset" />
      </label>
      <SegmentedControl<Shown> label="Teams shown" value={shown} onChange={setShown} options={[{ value: "active", label: "Active" }, { value: "archived", label: "Archived" }]} />
      {create ? <div className="ml-auto">{create}</div> : null}
    </div>
    <section aria-labelledby={`${id}-list`} className="mt-5 min-w-0" aria-busy={teams.isFetching || undefined}>
      <h2 id={`${id}-list`} className="sr-only">{shown === "active" ? "Active teams" : "Archived teams"}</h2>
      {teams.isLoading ? <LoadingState label="Loading teams…" /> : null}
      {teams.error ? <ErrorState title="Teams didn't load" description={teamError(teams.error, "Please try again in a moment.") ?? undefined} onRetry={() => void teams.refetch()} retrying={teams.isFetching} /> : null}
      {teams.data && !list.length ? query ? <EmptyState title="No teams match." description="Try another name or handle." />
        : shown === "archived" ? <EmptyState title="No archived teams." />
          : <EmptyState title="No teams yet." description="Teams let you mention a group, give it a channel and see what it owns." /> : null}
      {list.length ? <DataTable
        label={shown === "active" ? "Active teams" : "Archived teams"}
        rows={list}
        rowKey={(team) => team.id}
        rowName={(team) => team.name}
        columns={[
          { key: "team", header: "Team", cell: (team) => <RowTitle note={`@${team.handle}`}><Link href={path(team)} className="underline-offset-4 hover:underline">{team.name}</Link></RowTitle> },
          { key: "handle", header: "Handle", from: "details", cell: (team) => `@${team.handle}` },
          { key: "mine", header: "Yours", quiet: true, width: "w-28", from: "sm", cell: (team) => team.mine ? <StatusPill tone="neutral">Your team</StatusPill> : null, detail: (team) => team.mine ? "You are in this team" : "You are not in this team" },
          { key: "description", header: "About", width: "w-72", from: "xl", cell: (team) => team.description },
          { key: "members", header: "Members", width: "w-28", from: "md", cell: (team) => peopleCount(team.memberCount) },
          { key: "leads", header: "Leads", width: "w-36", from: "lg", cell: (team) => team.leads.length ? <AvatarStack names={team.leads.map((lead) => lead.label)} size="size-6" max={3} /> : "No lead", detail: (team) => team.leads.map((lead) => lead.label).join(", ") || "No lead" },
        ]}
        button={(team) => ({ key: "open", label: "Open", icon: ArrowUpRight, href: path(team) })}
        actions={(team) => can("MANAGE_TEAMS") ? [
          { key: "edit", label: "Edit team", icon: Pencil, onSelect: () => setDialog({ kind: "edit", id: team.id }) },
          team.archived
            ? { key: "restore", label: "Restore team", icon: ArchiveRestore, onSelect: () => setDialog({ kind: "archive", id: team.id }) }
            : { key: "archive", label: "Archive team", icon: Archive, danger: true, onSelect: () => setDialog({ kind: "archive", id: team.id }) },
        ] : []}
      /> : null}
    </section>
    {current && dialog?.kind === "edit" ? <TeamDialog workspaceId={workspaceId} team={current} onClose={close} onSaved={close} /> : null}
    {current && dialog?.kind === "archive" ? <ArchiveTeamDialog workspaceId={workspaceId} team={current} onClose={close} /> : null}
    {creating ? <TeamDialog workspaceId={workspaceId} onClose={() => setCreating(false)} onSaved={(team) => router.push(`/workspace/${workspaceId}/teams/${team.handle}`)} /> : null}
  </div>;
}
