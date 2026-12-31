"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import type { PageMeta } from "@repo/validators/page";
import type { CommentThreadView } from "@repo/validators/page-comment";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { usePagePanel } from "@/components/pages/SidePanel";
import { SidePanelFrame } from "@/components/pages/SidePanel";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import type { ResolvedAnchor } from "@/lib/pages/anchors";
import { commentStore } from "@/lib/pages/editor/comment-highlights";
import { EMPTY_COPY } from "@/lib/pages/labels";
import { trpc } from "@/lib/trpc/api-client";
import { CommentComposer } from "./CommentComposer";
import { CommentThread, type ThreadPlace } from "./CommentThread";
import { useCommentCounts, useCommentStore, usePageCommentActions } from "./useComments";

// The comments panel (knowledge FRD, FR-34 to FR-37): open and resolved threads in
// document order, docked at 1280 px and wider, a bottom sheet below.
//
// It is always mounted beside the page: it keeps the editor's highlights fed
// with the open threads (the comment store), opens itself when a highlight is
// selected, when "Comment" starts a thread, or when a link carries ?thread=,
// and renders only while open. Open threads follow the page's text; threads
// whose text was deleted are listed under Detached with their quote. Live:
// page.comments refetches both lists and the counts in every open tab
// (lib/live/rules.ts), keeping drafts in their fields.
export type CommentsPanelProps = { page: PageMeta; open: boolean; onClose: () => void };

type Tab = "open" | "resolved";

const toAnchor = (thread: CommentThreadView) => ({ id: thread.id, blockId: thread.blockId, quote: thread.quote, anchorStart: thread.anchorStart, anchorEnd: thread.anchorEnd });

// Open threads in the page's order, then the detached ones (oldest first).
export function orderThreads(threads: CommentThreadView[], resolved: Record<string, ResolvedAnchor>, editor: boolean) {
  const placeOf = (thread: CommentThreadView): ThreadPlace => {
    if (!editor) return "unknown";
    return resolved[thread.id]?.status === "detached" ? "detached" : "attached";
  };
  const position = (thread: CommentThreadView) => {
    const place = resolved[thread.id];
    return place?.status === "attached" ? place.from : Number.MAX_SAFE_INTEGER;
  };
  const attached = threads.filter((thread) => placeOf(thread) !== "detached")
    .sort((a, b) => position(a) - position(b) || new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  const detached = threads.filter((thread) => placeOf(thread) === "detached");
  return { attached, detached, placeOf };
}

export function CommentsPanel({ page, open, onClose }: CommentsPanelProps) {
  const store = commentStore(page.id);
  const { open: openPanel } = usePagePanel();
  const [tab, setTab] = useState<Tab>("open");
  const openThreads = trpc.pageComment.list.useQuery({ pageId: page.id, status: "open" }, { retry: false, staleTime: 15_000 });
  const resolvedThreads = trpc.pageComment.list.useQuery({ pageId: page.id, status: "resolved" }, { retry: false, staleTime: 15_000, enabled: open && tab === "resolved" });
  const counts = useCommentCounts(page.id);
  const actions = usePageCommentActions(page.id);
  const draft = useCommentStore(page.id, (state) => state.draft);
  const activeId = useCommentStore(page.id, (state) => state.activeId);
  const resolved = useCommentStore(page.id, (state) => state.resolved);
  const editor = useCommentStore(page.id, (state) => state.editor);
  const openRequest = useCommentStore(page.id, (state) => state.openRequest);
  const handledRequest = useRef(openRequest);

  // The editor draws the open threads.
  const data = openThreads.data;
  useEffect(() => { store.setThreads((data ?? []).map(toAnchor)); }, [store, data]);
  useEffect(() => () => store.setThreads([]), [store]);

  // A highlight selected or "Comment" chosen anywhere on the page.
  useEffect(() => {
    if (openRequest === handledRequest.current) return;
    handledRequest.current = openRequest;
    setTab("open");
    openPanel("comments");
  }, [openRequest, openPanel]);

  // A notification's link: /pages/<id>?thread=<threadId>.
  useEffect(() => {
    let thread: string | null = null;
    try {
      thread = new URLSearchParams(window.location.search).get("thread");
    } catch {
      thread = null;
    }
    if (thread) store.requestOpen(thread);
  }, [store]);

  // The active thread comes into view in the panel.
  useEffect(() => {
    if (!open || !activeId) return;
    const frame = requestAnimationFrame(() => document.getElementById(`thread-${activeId}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
    return () => cancelAnimationFrame(frame);
  }, [open, activeId, data]);

  const ordered = useMemo(() => orderThreads(data ?? [], resolved, editor), [data, resolved, editor]);
  if (!open) return null;

  const tabs = [
    { value: "open" as const, label: "Open", count: counts.data?.open },
    { value: "resolved" as const, label: "Resolved", count: counts.data?.resolved },
  ];
  const canComment = page.viewer.canComment && !page.archivedAt;
  const list = tab === "open" ? openThreads : resolvedThreads;

  return <SidePanelFrame title="Comments" onClose={onClose}>
    <div className="flex min-w-0 flex-col gap-3">
      <SegmentedControl label="Threads" options={tabs} value={tab} onChange={setTab} className="self-start" />
      {draft && canComment ? <section aria-label="New comment" className="min-w-0 rounded-xl border border-attention bg-surface p-3 shadow-card">
        <p className="mb-2 rounded-md border-l-2 border-attention bg-attention-soft px-2 py-1 text-xs leading-5 text-text-secondary">
          <span className="line-clamp-3 whitespace-pre-line wrap-anywhere">{draft.quote || "Comment on a block"}</span>
        </p>
        <CommentComposer
          workspaceId={page.workspaceId}
          label="Comment"
          submitLabel="Comment"
          autoFocus
          onSubmit={async (body) => {
            const thread = await actions.create.mutateAsync({ pageId: page.id, blockId: draft.blockId, quote: draft.quote, anchorStart: draft.anchorStart, anchorEnd: draft.anchorEnd, body });
            store.clearDraft();
            store.setActive(thread.id);
            setTab("open");
          }}
          onCancel={() => store.clearDraft()}
        />
      </section> : null}
      {list.isPending && list.fetchStatus !== "idle" ? <LoadingState label="Loading comments…" />
        : list.isError ? <ErrorState title="Could not load comments" description="Please try again in a moment." onRetry={() => void list.refetch()} retrying={list.isFetching} />
          : tab === "open" ? <OpenThreads ordered={ordered} workspaceId={page.workspaceId} activeId={activeId} showEmpty={!draft} onShow={editor ? (id) => store.jumpTo(id) : undefined} />
            : (resolvedThreads.data ?? []).length ? <ul className="flex min-w-0 flex-col gap-3" aria-label="Resolved threads">
              {(resolvedThreads.data ?? []).map((thread) => <li key={thread.id}><CommentThread thread={thread} workspaceId={page.workspaceId} place="unknown" active={false} /></li>)}
            </ul>
              : <p className="py-6 text-center text-sm text-text-muted">No resolved threads yet.</p>}
    </div>
  </SidePanelFrame>;
}

function OpenThreads({ ordered, workspaceId, activeId, showEmpty, onShow }: {
  ordered: ReturnType<typeof orderThreads>;
  workspaceId: string;
  activeId: string | null;
  showEmpty: boolean;
  onShow?: (threadId: string) => void;
}) {
  const { attached, detached, placeOf } = ordered;
  if (!attached.length && !detached.length) return showEmpty ? <p className="py-6 text-center text-sm text-text-muted">{EMPTY_COPY.comments}</p> : null;
  return <>
    {attached.length ? <ul className="flex min-w-0 flex-col gap-3" aria-label="Open threads">
      {attached.map((thread) => <li key={thread.id}>
        <CommentThread thread={thread} workspaceId={workspaceId} place={placeOf(thread)} active={thread.id === activeId} onShow={onShow ? () => onShow(thread.id) : undefined} />
      </li>)}
    </ul> : null}
    {detached.length ? <section aria-labelledby="detached-threads" className="min-w-0">
      <h3 id="detached-threads" className="type-canopy-label mb-1 mt-2 text-xs tracking-[0.06em]">Detached</h3>
      <p className="mb-2 text-xs text-text-muted">The text these threads were on was deleted. They keep their quote.</p>
      <ul className="flex min-w-0 flex-col gap-3" aria-label="Detached threads">
        {detached.map((thread) => <li key={thread.id}><CommentThread thread={thread} workspaceId={workspaceId} place="detached" active={thread.id === activeId} /></li>)}
      </ul>
    </section> : null}
  </>;
}
