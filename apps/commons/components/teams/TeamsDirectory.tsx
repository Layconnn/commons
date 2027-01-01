"use client";

import { Plus, Search, UsersRound } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";

import type { TeamListItem } from "@repo/validators/enterprise";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { AvatarStack } from "@/components/ui/AvatarStack";
import { Button } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useCapabilities } from "@/hooks/useCapabilities";
import { teamError, useTeams } from "@/hooks/useTeams";
import { peopleCount } from "@/lib/enterprise/team-handles";

import { TeamDialog } from "./TeamDialog";

// The workspace's teams (H7 F2.1, FR-13), on the sidebar's Teams page and on
// Organization → Teams: name, handle, members and leads, archived ones behind
// a filter. Live: team.changed refetches team.list (lib/live/rules.ts).
type Shown = "active" | "archived";

function TeamCard({ workspaceId, team }: { workspaceId: string; team: TeamListItem }) {
  return <article className="canopy-lift relative flex h-full min-w-0 flex-col gap-3 rounded-sm border border-border-subtle bg-surface p-4 transition-colors duration-150 hover:border-border">
    <div className="flex min-w-0 items-start gap-3">
      <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-sm bg-surface-subtle text-text-muted"><UsersRound size={18} /></span>
      <div className="min-w-0 flex-1">
        <h3 className="m-0 text-sm font-semibold leading-6 text-text-primary">
          <Link href={`/workspace/${workspaceId}/teams/${team.handle}`} className="wrap-anywhere underline-offset-4 after:absolute after:inset-0 after:rounded-sm after:content-[''] hover:underline focus-visible:after:outline-2 focus-visible:after:outline-focus-ring">{team.name}</Link>
        </h3>
        <p className="m-0 truncate text-xs text-text-muted">@{team.handle}</p>
      </div>
      {team.mine ? <StatusPill tone="neutral">Your team</StatusPill> : null}
    </div>
    {team.description ? <p className="m-0 line-clamp-2 wrap-anywhere text-xs leading-5 text-text-secondary">{team.description}</p> : null}
    <div className="mt-auto flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3 text-xs text-text-secondary">
      <span>{peopleCount(team.memberCount)}</span>
      {team.leads.length ? <span className="inline-flex items-center gap-2">{team.leads.length === 1 ? "Lead" : "Leads"}<AvatarStack names={team.leads.map((lead) => lead.label)} /></span> : <span className="text-text-muted">No lead</span>}
    </div>
  </article>;
}

export function TeamsDirectory({ workspaceId }: { workspaceId: string }) {
  const id = useId();
  const router = useRouter();
  const { can } = useCapabilities(workspaceId);
  const [shown, setShown] = useState<Shown>("active");
  const [text, setText] = useState("");
  const [creating, setCreating] = useState(false);
  const teams = useTeams(workspaceId, { archived: shown === "archived" });
  const query = text.trim().replace(/^@/, "").toLowerCase();
  const all = teams.data ?? [];
  const list = all.filter((team) => !query || team.name.toLowerCase().includes(query) || team.handle.includes(query));
  const create = can("MANAGE_TEAMS") ? <Button variant="primary" icon={<Plus size={15} aria-hidden="true" />} onClick={() => setCreating(true)}>New team</Button> : null;

  return <div className="min-w-0">
    <div className="flex min-w-0 flex-wrap items-center gap-3">
      <label className="inline-flex min-h-9 min-w-0 flex-[1_1_12rem] items-center gap-2 rounded-sm border border-control-border bg-surface pl-2.5 canopy-field-frame sm:max-w-xs">
        <span className="sr-only">Find a team</span>
        <Search size={14} aria-hidden="true" className="shrink-0 text-text-muted" />
        <input type="search" value={text} maxLength={60} onChange={(event) => setText(event.target.value)} placeholder="Find a team" className="min-h-9 w-full min-w-0 rounded-sm bg-transparent pr-2.5 text-xs text-text-primary placeholder:text-text-muted canopy-inset" />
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
      {list.length ? <ul aria-labelledby={`${id}-list`} className="canopy-stagger m-0 grid list-none grid-cols-1 gap-4 p-0 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {list.map((team) => <li key={team.id} className="min-w-0"><TeamCard workspaceId={workspaceId} team={team} /></li>)}
      </ul> : null}
    </section>
    {creating ? <TeamDialog workspaceId={workspaceId} onClose={() => setCreating(false)} onSaved={(team) => router.push(`/workspace/${workspaceId}/teams/${team.handle}`)} /> : null}
  </div>;
}
