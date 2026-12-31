"use client";

import { useSyncExternalStore } from "react";

import { trpc } from "@/lib/trpc/api-client";
import { commentStore, type CommentStoreState } from "@/lib/pages/editor/comment-highlights";

// A page's comment store (lib/pages/editor/comment-highlights.ts), read in React.
export function useCommentStore<T>(pageId: string, select: (state: CommentStoreState) => T): T {
  const store = commentStore(pageId);
  return useSyncExternalStore(store.subscribe, () => select(store.get()), () => select(store.get()));
}

// Open and resolved counts for the header button and the panel's tabs.
// Live: page.comments refetches them (lib/live/rules.ts).
export function useCommentCounts(pageId: string) {
  return trpc.pageComment.counts.useQuery({ pageId }, { retry: false, staleTime: 15_000 });
}

// The comment mutations of one page. This tab refreshes at once; other tabs
// and members follow the page.comments notice.
export function usePageCommentActions(pageId: string) {
  const utils = trpc.useUtils();
  const refresh = () => Promise.allSettled([utils.pageComment.list.invalidate({ pageId }), utils.pageComment.counts.invalidate({ pageId })]);
  const options = { onSuccess: refresh, onError: refresh };
  return {
    create: trpc.pageComment.create.useMutation(options),
    reply: trpc.pageComment.reply.useMutation(options),
    edit: trpc.pageComment.edit.useMutation(options),
    remove: trpc.pageComment.delete.useMutation(options),
    resolve: trpc.pageComment.resolve.useMutation(options),
    reopen: trpc.pageComment.reopen.useMutation(options),
  };
}
