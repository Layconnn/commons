"use client";

import { MessageSquare } from "lucide-react";

import type { PageMeta } from "@repo/validators/page";
import { usePagePanel } from "@/components/pages/SidePanel";
import { useCommentCounts } from "./useComments";

// The header's comment count (knowledge FRD, F9.4): opens or closes the
// comments panel (a bottom sheet on phones). Live: page.comments refetches
// the count.
export function CommentsButton({ page }: { page: PageMeta }) {
  const { panel, open, close } = usePagePanel();
  const counts = useCommentCounts(page.id);
  const count = counts.data?.open ?? 0;
  const shown = panel === "comments";
  const label = count ? `Comments, ${count} open` : "Comments";
  return <button
    type="button"
    aria-pressed={shown}
    aria-label={label}
    onClick={() => (shown ? close() : open("comments"))}
    className={`inline-flex min-h-9 pointer-coarse:min-h-11 items-center gap-1.5 rounded-sm border px-3 text-sm font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${shown ? "border-border bg-surface-active text-text-primary" : "border-border bg-surface text-text-secondary hover:bg-surface-hover hover:text-text-primary"}`}
  >
    <MessageSquare size={15} aria-hidden="true" />
    <span className="hidden sm:inline">Comments</span>
    {count ? <span aria-hidden="true" className="min-w-5 rounded-full bg-attention-soft px-1.5 text-center text-xs font-semibold text-attention-text">{count}</span> : null}
  </button>;
}
