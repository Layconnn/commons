"use client";

import { Plus, Search } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";

import { EmptyState, ErrorState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { PageIntro } from "@/components/ui/PageIntro";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useChannelCreationPolicy } from "@/hooks/useChannels";
import { useDebounced } from "@/hooks/useDebounced";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { EMPTY_COPY } from "@/lib/realtime/labels";
import { trpc } from "@/lib/trpc/api-client";

import { ChannelTable } from "./ChannelTable";
import { channelError } from "./channelUI";
import { CreateChannelDialog } from "./CreateChannelDialog";

type Tab = "active" | "archived";

// Browse channels (real time FRD, F2, FR-3, FR-7): the workspace's public
// channels with description, participant count and whether you have joined,
// searchable by name; archived channels on their own tab. Private channels
// never appear here (NFR-2). Each row joins, opens or changes its channel. Updates live through conversation.changed (channel.browse rule).
export function BrowseChannels({ workspaceId }: { workspaceId: string }) {
  const workspace = useWorkspaceDetail(workspaceId);
  const policy = useChannelCreationPolicy(workspaceId);
  const searchId = useId();
  const [tab, setTab] = useState<Tab>("active");
  const [text, setText] = useState("");
  const query = useDebounced(text.trim(), 200);
  const [creating, setCreating] = useState(false);
  const browse = trpc.channel.browse.useQuery({ workspaceId, query: query || undefined, archived: tab === "archived" }, { placeholderData: (previous) => previous });
  const items = browse.data ?? [];
  const canManage = workspace.data?.viewerRole === "OWNER" || workspace.data?.viewerRole === "ADMIN";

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
        <ChannelTable workspaceId={workspaceId} label={tab === "archived" ? "Archived channels" : "Channels"} channels={items} canManage={canManage} />
      </> : null}
    </section>
    {creating ? <CreateChannelDialog workspaceId={workspaceId} onClose={() => setCreating(false)} /> : null}
  </div>;
}
