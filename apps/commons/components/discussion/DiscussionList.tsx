"use client";

import Link from "next/link";
import { useRef } from "react";
import { ChevronUp, LoaderCircle } from "lucide-react";

import { ErrorState } from "@/components/common/StateNotice";
import { DiscussionTable } from "@/components/discussion/DiscussionTable";
import { useAuth } from "@/hooks/useAuth";
import type { useDiscussionList } from "@/hooks/useDiscussion";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { Button } from "@/components/ui/Button";
import { useNewItems, useScrollAnchor } from "@/lib/live/useLiveThread";

function DiscussionSkeleton() {
  return (
    <div role="status" aria-label="Loading discussions" className="divide-y divide-border border-y border-border">
      <span className="sr-only">Loading discussions...</span>
      {[1, 2, 3, 4].map((item) => (
        <div key={item} aria-hidden="true" className="flex items-center gap-3.5 py-4">
          <span className="size-9 shrink-0 animate-pulse rounded-full bg-surface-active" />
          <span className="min-w-0 flex-1 space-y-3">
            <span className="block h-4 w-[min(28rem,82%)] animate-pulse rounded-sm bg-surface-active" />
            <span className="block h-3 w-36 animate-pulse rounded-sm bg-surface-active" />
          </span>
        </div>
      ))}
    </div>
  );
}

export function DiscussionList({ workspaceId, query, onCreate, accessDenied = false }: {
  workspaceId: string;
  query: ReturnType<typeof useDiscussionList>;
  // Absent when the viewer may not start discussions.
  onCreate?: () => void;
  accessDenied?: boolean;
}) {
  const { user } = useAuth();
  const workspace = useWorkspaceDetail(workspaceId, Boolean(user));
  const role = workspace.data?.viewerRole;
  const canManageOthers = role === "OWNER" || role === "ADMIN";
  // Live updates (FR-4, FR-14, FR-15): new discussions arrive at the top; if
  // you have scrolled down, your place is kept and a pill says how many.
  const listRef = useRef<HTMLDivElement>(null);
  useScrollAnchor(listRef, query.data);
  const { unseen, jump } = useNewItems(listRef, (query.data?.pages.flatMap((page) => page.items) ?? []).map((item) => ({
    id: item.id, from: "", own: Boolean(user && item.author?.id === user.id),
  })), Boolean(query.data));
  const denied = accessDenied || workspace.error?.data?.code === "FORBIDDEN" || workspace.error?.data?.code === "UNAUTHORIZED" || query.error?.data?.code === "FORBIDDEN" || query.error?.data?.code === "UNAUTHORIZED";
  if (denied) {
    return <div className="space-y-4"><ErrorState title="Discussion access restricted" description="You may no longer have access to this workspace's discussions." /><Link href="/workspace" className="inline-flex items-center min-h-9 font-semibold text-brand-link underline decoration-1 underline-offset-4 hover:decoration-2 pointer-coarse:min-h-11">All workspaces</Link></div>;
  }
  if (query.isLoading && !query.data) return <DiscussionSkeleton />;
  if (query.error && !query.data) {
    return <div className="space-y-3"><ErrorState title="Could not load discussions" description="The conversation list is temporarily unavailable." /><button type="button" onClick={() => void query.refetch()} className="min-h-9 font-semibold text-brand-link underline decoration-1 underline-offset-4 hover:decoration-2 pointer-coarse:min-h-11">Try again</button></div>;
  }

  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <div ref={listRef} className="[overflow-anchor:none]">
      {unseen.length ? (
        <div className="pointer-events-none fixed inset-x-0 top-20 z-30 flex justify-center">
          <button type="button" onClick={jump} className="pointer-events-auto inline-flex min-h-11 items-center gap-2 rounded-sm bg-brand-action px-4 text-sm font-semibold text-on-brand-action shadow-float">
            <ChevronUp size={16} aria-hidden="true" />{unseen.length === 1 ? "1 new discussion" : `${unseen.length} new discussions`}
          </button>
        </div>
      ) : null}
      {query.error && query.data ? (
        <div className="mb-4 space-y-2">
          <ErrorState title={query.isFetchNextPageError ? "Could not load more discussions" : "Could not refresh discussions"} description="The discussions already on this page are still available." />
          <button type="button" onClick={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())} className="min-h-9 font-semibold text-brand-link underline decoration-1 underline-offset-4 hover:decoration-2 pointer-coarse:min-h-11">Try again</button>
        </div>
      ) : null}
      {!items.length && !query.error ? (
        <div className="canopy-rise border-t border-border py-8">
          <h3 className="type-section-title m-0">Start with the question worth keeping.</h3>
          <p className="mt-2 max-w-[60ch] text-text-secondary">Share an update or open a question. Replies will stay with the discussion so the next person can pick up the context.</p>
          {onCreate ? <Button variant="primary" className="mt-5" onClick={onCreate}>Start the first discussion</Button> : null}
        </div>
      ) : null}
      {items.length ? <div className="canopy-rise"><DiscussionTable
        workspaceId={workspaceId}
        label="Discussions"
        discussions={items}
        canManage={(discussion) => Boolean(user && workspace.data && !workspace.error && (discussion.author?.id === user.id || canManageOthers))}
      /></div> : null}
      {query.hasNextPage && !query.isFetchNextPageError ? (
        <div className="flex justify-center py-5">
          <Button variant="secondary" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()} icon={query.isFetchingNextPage ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : null}>
            {query.isFetchingNextPage ? "Loading discussions..." : "Load more discussions"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
