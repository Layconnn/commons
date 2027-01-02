"use client";

import { Archive, Check, Plus, Search } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";

import { EmptyState, ErrorState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { PageIntro } from "@/components/ui/PageIntro";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useChannelActions, useChannelCreationPolicy } from "@/hooks/useChannels";
import { useDebounced } from "@/hooks/useDebounced";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { EMPTY_COPY } from "@/lib/realtime/labels";
import { trpc } from "@/lib/trpc/api-client";

import { channelError, participantsLabel } from "./channelUI";
import { CreateChannelDialog } from "./CreateChannelDialog";

type Tab = "active" | "archived";

// Browse channels (real time FRD, F2, FR-3, FR-7): the workspace's public
// channels with description, participant count and whether you have joined,
// searchable by name; archived channels on their own tab. Private channels
// never appear here (NFR-2). Join from the list or open a channel to read it
// first. Updates live through conversation.changed (channel.browse rule).
export function BrowseChannels({ workspaceId }: { workspaceId: string }) {
  const workspace = useWorkspaceDetail(workspaceId);
  const policy = useChannelCreationPolicy(workspaceId);
  const { join } = useChannelActions(workspaceId);
  const searchId = useId();
  const [tab, setTab] = useState<Tab>("active");
  const [text, setText] = useState("");
  const query = useDebounced(text.trim(), 200);
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState<string | null>(null);
  const browse = trpc.channel.browse.useQuery({ workspaceId, query: query || undefined, archived: tab === "archived" }, { placeholderData: (previous) => previous });
  const items = browse.data ?? [];
  const joinError = channelError(join.error, "Could not join the channel. Please try again.");

  const onJoin = (conversationId: string) => {
    setJoining(conversationId);
    join.mutate({ workspaceId, conversationId }, { onSettled: () => setJoining(null) });
  };

  return <div className="w-full min-w-0 pb-10">
    <PageIntro
      eyebrow={workspace.data ? <Link href={`/workspace/${workspaceId}`}>{workspace.data.name}</Link> : "Workspace"}
      title="Channels"
      meta={<span>Public channels anyone in the workspace can find and join.</span>}
      actions={policy.data?.canCreate ? <Button variant="primary" icon={<Plus size={15} aria-hidden="true" />} onClick={() => setCreating(true)}>Create a channel</Button> : null}
    />

    <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div role="search" className="flex min-h-10 w-full min-w-0 items-center gap-2 rounded-sm border border-control-border bg-surface px-3 sm:max-w-md canopy-field-frame">
        <Search size={15} aria-hidden="true" className="shrink-0 text-text-muted" />
        <label htmlFor={searchId} className="sr-only">Search channels by name</label>
        <input id={searchId} type="search" value={text} maxLength={80} autoComplete="off" onChange={(event) => setText(event.target.value)}
          placeholder="Search channels" className="canopy-inset h-10 w-full min-w-0 bg-transparent text-base text-text-primary placeholder:text-text-muted" />
      </div>
      <SegmentedControl className="shrink-0 self-start sm:self-auto" label="Which channels" value={tab} onChange={setTab} options={[{ value: "active", label: "Channels" }, { value: "archived", label: "Archived" }]} />
    </div>

    {joinError ? <p role="alert" className="mt-4 text-sm text-danger">{joinError}</p> : null}

    <section aria-label={tab === "archived" ? "Archived channels" : "Channels"} className="mt-5">
      {browse.isLoading && !browse.data ? <div role="status" aria-label="Loading channels" className="divide-y divide-border border-y border-border">
        {[1, 2, 3].map((row) => <div key={row} aria-hidden="true" className="space-y-2 py-4"><span className="block h-4 w-40 animate-pulse rounded-sm bg-surface-active" /><span className="block h-3 w-2/3 animate-pulse rounded-sm bg-surface-subtle" /></div>)}
      </div> : null}
      {browse.error && !browse.data ? <ErrorState title="Could not load channels" description={channelError(browse.error, "Please try again in a moment.") ?? undefined} onRetry={() => void browse.refetch()} retrying={browse.isFetching} /> : null}
      {browse.data && !items.length ? <EmptyState
        title={query ? `No channels match “${query}”` : tab === "archived" ? "No archived channels" : "No public channels yet"}
        description={query ? "Try another name." : tab === "archived" ? "Archived channels stay readable here." : EMPTY_COPY.browse} /> : null}
      {items.length ? <>
        <p role="status" className="mb-2.5 text-sm text-text-secondary">{items.length} {items.length === 1 ? "channel" : "channels"}</p>
        <ul className="divide-y divide-border border-y border-border">
          {items.map((channel) => <li key={channel.id} className="canopy-row flex min-w-0 flex-row items-start gap-4 py-4 hover:bg-surface-hover sm:items-center">
            <div className="min-w-0 flex-1">
              <h2 className="m-0 flex min-w-0 items-center gap-2 text-[1.0625rem] font-semibold leading-snug text-text-primary">
                {channel.archivedAt ? <Archive aria-hidden="true" className="size-4 shrink-0 text-text-secondary" /> : null}
                <Link href={`/workspace/${workspaceId}/c/${channel.id}`} className="min-w-0 wrap-anywhere underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">{channel.name}</Link>
              </h2>
              <p className="m-0 mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-text-secondary">
                {channel.joined ? <span className="inline-flex items-center gap-1 font-semibold text-text-primary"><Check size={14} aria-hidden="true" />Joined</span> : null}
                {channel.joined ? <span aria-hidden="true">·</span> : null}
                <span>{participantsLabel(channel.memberCount)}</span>
                {channel.archivedAt ? <><span aria-hidden="true">·</span><span>Archived</span></> : null}
              </p>
              {channel.description ? <p className="m-0 mt-1.5 line-clamp-2 max-w-[72ch] wrap-anywhere text-text-secondary">{channel.description}</p> : null}
            </div>
            {!channel.joined && !channel.archivedAt
              ? <Button size="sm" variant="secondary" aria-label={`Join #${channel.name}`} disabled={joining === channel.id} onClick={() => onJoin(channel.id)}>
                {joining === channel.id ? "Joining..." : "Join"}
              </Button>
              : null}
          </li>)}
        </ul>
      </> : null}
    </section>
    {creating ? <CreateChannelDialog workspaceId={workspaceId} onClose={() => setCreating(false)} /> : null}
  </div>;
}
