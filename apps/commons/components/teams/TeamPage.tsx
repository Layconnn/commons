"use client";

import { Hash, Lock, Scale, SquareCheckBig, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import type { TeamOwnedItem, TeamView } from "@repo/validators/enterprise";
import type { TaskStatusValue } from "@repo/validators/task";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { StatusPill, type StatusTone } from "@/components/ui/Canopy";
import { PageIntro } from "@/components/ui/PageIntro";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useSidebarChannels } from "@/hooks/useChannels";
import { teamError, useTeamActions, useTeams } from "@/hooks/useTeams";
import { peopleCount } from "@/lib/enterprise/team-handles";
import { trpc } from "@/lib/trpc/api-client";
import { STATUS_LABELS } from "@/lib/work/labels";

import { TeamDialog } from "./TeamDialog";
import { TeamMembers } from "./TeamMembers";

// A team's page (H7 F2.2, FR-9, FR-11 to FR-13): its people, the decisions and
// open tasks it owns, and the channels it is in (only those the viewer can
// see). Full content width. Live: team.changed, and the decision, task and
// conversation rules (lib/live/rules.ts).
type Tab = "members" | "decisions" | "tasks" | "channels";
const TABS: ReadonlyArray<{ value: Tab; label: string }> = [
  { value: "members", label: "Members" }, { value: "decisions", label: "Decisions" }, { value: "tasks", label: "Tasks" }, { value: "channels", label: "Channels" },
];

const DECISION_STATUS: Record<string, { label: string; tone: StatusTone }> = {
  PROPOSED: { label: "Proposed", tone: "proposal" }, DECIDED: { label: "Decided", tone: "decided" }, SUPERSEDED: { label: "Replaced", tone: "replaced" },
};

function OwnedStatus({ item }: { item: TeamOwnedItem }) {
  if (item.kind === "task") return <StatusPill tone="neutral">{STATUS_LABELS[item.status as TaskStatusValue] ?? item.status}</StatusPill>;
  const status = DECISION_STATUS[item.status];
  return <StatusPill tone={status?.tone ?? "neutral"}>{status?.label ?? item.status}</StatusPill>;
}

function Owned({ team, kind }: { team: TeamView; kind: "decisions" | "tasks" }) {
  const [status, setStatus] = useState<"all" | "PROPOSED" | "DECIDED">("all");
  const owned = trpc.team.owned.useInfiniteQuery(
    { teamId: team.id, kind, ...(kind === "decisions" && status !== "all" ? { status } : {}) },
    { getNextPageParam: (page) => page.nextCursor ?? undefined, placeholderData: (previous) => previous },
  );
  const items = owned.data?.pages.flatMap((page) => page.items) ?? [];
  const Icon = kind === "decisions" ? Scale : SquareCheckBig;
  return <div className="min-w-0" aria-busy={owned.isFetching || undefined}>
    {kind === "decisions" ? <SegmentedControl label="Status" value={status} onChange={setStatus} options={[{ value: "all", label: "All" }, { value: "PROPOSED", label: "Proposed" }, { value: "DECIDED", label: "Decided" }]} className="mb-3" /> : null}
    {owned.isLoading ? <LoadingState label={kind === "decisions" ? "Loading decisions…" : "Loading tasks…"} /> : null}
    {owned.error ? <ErrorState title={kind === "decisions" ? "Decisions didn't load" : "Tasks didn't load"} onRetry={() => void owned.refetch()} retrying={owned.isFetching} /> : null}
    {owned.data && !items.length ? <EmptyState title={kind === "decisions" ? "No decisions here." : "No open tasks."} description={`Choose @${team.handle} as the team on a ${kind === "decisions" ? "decision" : "task"} and it shows here.`} /> : null}
    {items.length ? <ul aria-label={kind === "decisions" ? "Decisions this team owns" : "Open tasks this team owns"} className="m-0 list-none rounded-sm border border-border-subtle bg-surface p-0">
      {items.map((item) => <li key={item.id} className="border-t border-border-subtle first:border-t-0">
        <Link href={item.href} className="flex min-h-12 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm hover:bg-surface-subtle">
          <Icon size={15} aria-hidden="true" className="shrink-0 text-text-muted" />
          {item.ref ? <span className="shrink-0 text-xs text-text-muted">{item.ref}</span> : null}
          <span className="min-w-0 flex-[1_1_10rem] wrap-anywhere font-medium text-text-primary">{item.title}</span>
          <OwnedStatus item={item} />
        </Link>
      </li>)}
    </ul> : null}
    {owned.hasNextPage ? <Button className="mt-3" disabled={owned.isFetchingNextPage} onClick={() => void owned.fetchNextPage()}>{owned.isFetchingNextPage ? "Loading..." : "Show more"}</Button> : null}
  </div>;
}

function Channels({ team }: { team: TeamView }) {
  const id = useId();
  const { workspaceId } = team;
  const joined = useSidebarChannels(workspaceId);
  const browse = trpc.channel.browse.useQuery({ workspaceId }, { staleTime: 30_000, retry: false });
  const { addToChannel, removeFromChannel } = useTeamActions(workspaceId);
  const [chosen, setChosen] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);
  const known = new Map([...(browse.data ?? []).map((channel) => [channel.id, channel.name] as const), ...(joined.channels ?? []).map((channel) => [channel.id, channel.name ?? ""] as const)]);
  const options = [...known].filter(([channelId, name]) => name !== "general" && !team.channels.some((channel) => channel.id === channelId)).sort((a, b) => a[1].localeCompare(b[1]));
  const busy = addToChannel.isPending || removeFromChannel.isPending;
  const error = teamError(addToChannel.error ?? removeFromChannel.error, "Could not change the channels. Please try again.");
  return <div className="min-w-0">
    {!team.archived && options.length ? <div className="flex min-w-0 max-w-lg gap-2">
      <label htmlFor={`${id}-channel`} className="sr-only">Channel</label>
      <select id={`${id}-channel`} value={chosen} disabled={busy} onChange={(event) => { addToChannel.reset(); setChosen(event.target.value); }}
        className="min-h-9 w-full min-w-0 rounded-sm border border-control-border bg-surface px-2.5 text-sm pointer-coarse:min-h-11 text-text-primary">
        <option value="">Choose a channel</option>
        {options.map(([channelId, name]) => <option key={channelId} value={channelId}>#{name}</option>)}
      </select>
      <Button disabled={!chosen || busy} onClick={() => { removeFromChannel.reset(); addToChannel.mutate({ teamId: team.id, conversationId: chosen }, { onSuccess: () => setChosen("") }); }}>{addToChannel.isPending ? "Adding..." : "Add to channel"}</Button>
    </div> : null}
    <p className="m-0 mt-2 text-xs leading-5 text-text-muted">The team&rsquo;s people join the channel, and people who join the team later do too. Channel creators and workspace managers can do this.</p>
    {error ? <p role="alert" className="mt-3 text-sm text-danger">{error}</p> : null}
    {team.channels.length ? <ul aria-label="Channels this team is in" className="m-0 mt-3 list-none rounded-sm border border-border-subtle bg-surface p-0">
      {team.channels.map((channel) => <li key={channel.id} className="flex min-h-12 min-w-0 flex-wrap items-center gap-2 border-t border-border-subtle px-4 py-2 first:border-t-0">
        {channel.kind === "PRIVATE_CHANNEL" ? <Lock size={14} aria-hidden="true" className="shrink-0 text-text-muted" /> : <Hash size={14} aria-hidden="true" className="shrink-0 text-text-muted" />}
        <Link href={`/workspace/${workspaceId}/c/${channel.id}`} className="min-w-0 truncate text-sm font-medium text-text-primary underline-offset-4 hover:underline">{channel.name}</Link>
        {channel.kind === "PRIVATE_CHANNEL" ? <span className="text-xs text-text-muted">Private</span> : null}
        {confirming === channel.id ? <span className="ml-auto flex gap-1.5">
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>Keep</Button>
          <Button size="sm" variant="danger" disabled={busy} aria-label={`Remove from #${channel.name}, confirm`}
            onClick={() => { addToChannel.reset(); removeFromChannel.mutate({ teamId: team.id, conversationId: channel.id }, { onSettled: () => setConfirming(null) }); }}>Remove</Button>
        </span> : <button type="button" aria-label={`Remove the team from #${channel.name}`} onClick={() => { removeFromChannel.reset(); setConfirming(channel.id); }}
          className="ml-auto grid size-9 place-items-center pointer-coarse:size-11 rounded-sm text-text-muted hover:bg-surface-hover hover:text-text-primary"><X size={15} aria-hidden="true" /></button>}
      </li>)}
    </ul> : <div className="mt-3"><EmptyState title="Not in any channel you can see." /></div>}
  </div>;
}

function Loaded({ team }: { team: TeamView }) {
  const router = useRouter();
  const id = useId();
  const { setArchived } = useTeamActions(team.workspaceId);
  const [tab, setTab] = useState<Tab>("members");
  const [editing, setEditing] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const error = teamError(setArchived.error, "Could not save. Please try again.");
  const onTabKey = (event: KeyboardEvent) => {
    const index = TABS.findIndex((item) => item.value === tab);
    const next = event.key === "ArrowRight" ? (index + 1) % TABS.length : event.key === "ArrowLeft" ? (index - 1 + TABS.length) % TABS.length : event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    setTab(TABS[next]!.value);
    tabRefs.current[next]?.focus();
  };
  return <>
    <PageIntro
      eyebrow={<Link href={`/workspace/${team.workspaceId}/teams`} className="text-brand-link hover:underline">Teams</Link>}
      title={team.name}
      meta={<><span>@{team.handle}</span><span aria-hidden="true">·</span><span>{peopleCount(team.memberCount)}</span>{team.archived ? <StatusPill tone="replaced">Archived</StatusPill> : null}</>}
      actions={team.canManage ? confirmArchive ? <>
        <Button variant="ghost" disabled={setArchived.isPending} onClick={() => setConfirmArchive(false)}>Keep it</Button>
        <Button variant="danger" disabled={setArchived.isPending} onClick={() => setArchived.mutate({ teamId: team.id, archived: true }, { onSettled: () => setConfirmArchive(false) })}>{setArchived.isPending ? "Archiving..." : "Archive team"}</Button>
      </> : <>
        <Button onClick={() => setEditing(true)}>Edit</Button>
        {team.archived
          ? <Button disabled={setArchived.isPending} onClick={() => setArchived.mutate({ teamId: team.id, archived: false })}>{setArchived.isPending ? "Restoring..." : "Restore"}</Button>
          : <Button onClick={() => { setArchived.reset(); setConfirmArchive(true); }}>Archive</Button>}
      </> : null}
    >
      {team.description ? <p className="m-0 mt-3 max-w-[70ch] wrap-anywhere text-sm leading-6 text-text-secondary">{team.description}</p> : null}
    </PageIntro>
    {confirmArchive ? <p role="status" className="mt-4 text-sm text-text-secondary">An archived team keeps its decisions, tasks and history. It can&rsquo;t be mentioned or added to channels, and its permissions stop until you restore it.</p> : null}
    {team.archived ? <p className="mt-4 rounded-sm border-l-2 border-callout-line bg-callout px-3 py-2 text-sm text-text-primary">This team is archived. It can&rsquo;t be mentioned or changed until it is restored.</p> : null}
    {error ? <p role="alert" className="mt-4 text-sm text-danger">{error}</p> : null}
    <div role="tablist" aria-label="Team" onKeyDown={onTabKey} className="mt-6 flex gap-1 overflow-x-auto border-b border-border-subtle">
      {TABS.map((item, index) => <button key={item.value} ref={(node) => { tabRefs.current[index] = node; }} type="button" role="tab" id={`${id}-${item.value}`}
        aria-selected={tab === item.value} aria-controls={`${id}-panel`} tabIndex={tab === item.value ? 0 : -1} onClick={() => setTab(item.value)}
        className={`min-h-10 shrink-0 border-b-2 px-3 text-sm font-medium transition-colors duration-150 ${tab === item.value ? "border-brand-link text-text-primary" : "border-transparent text-text-secondary hover:text-text-primary"}`}>{item.label}</button>)}
    </div>
    <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`} className="min-w-0 pt-5">
      {tab === "members" ? <TeamMembers team={team} /> : tab === "channels" ? <Channels team={team} /> : <Owned key={tab} team={team} kind={tab} />}
    </div>
    {editing ? <TeamDialog workspaceId={team.workspaceId} team={team} onClose={() => setEditing(false)}
      onSaved={(saved) => { setEditing(false); if (saved.handle !== team.handle) router.replace(`/workspace/${team.workspaceId}/teams/${saved.handle}`); }} /> : null}
  </>;
}

export function TeamPage({ workspaceId, handle }: { workspaceId: string; handle: string }) {
  const router = useRouter();
  const team = trpc.team.get.useQuery({ workspaceId, handle }, { retry: false });
  const gone = team.error?.data?.code === "NOT_FOUND" || team.error?.data?.code === "BAD_REQUEST";
  // Someone renamed the handle while this page was open: follow the team.
  const teamId = team.data?.id;
  const teams = useTeams(workspaceId, { enabled: Boolean(gone && teamId) });
  const renamed = gone && teamId ? teams.data?.find((item) => item.id === teamId && item.handle !== handle)?.handle : undefined;
  useEffect(() => { if (renamed) router.replace(`/workspace/${workspaceId}/teams/${renamed}`); }, [renamed, router, workspaceId]);
  return <div className="w-full min-w-0 max-w-none pb-12">
    {team.isLoading || renamed ? <LoadingState label="Loading the team…" />
      : gone ? <div className="space-y-3"><EmptyState title="Team not found." description="It may have a new handle, or you may not have access." /><Link href={`/workspace/${workspaceId}/teams`} className="text-sm font-medium text-brand-link underline-offset-4 hover:underline">All teams</Link></div>
        : team.data ? <Loaded key={team.data.id} team={team.data} />
          : <ErrorState title="The team didn't load" description="Please try again in a moment." onRetry={() => void team.refetch()} retrying={team.isFetching} />}
  </div>;
}
