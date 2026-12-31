"use client";

import { MessageSquarePlus } from "lucide-react";

import { commentStore } from "@/lib/pages/editor/comment-highlights";

// "Comment" on a selection or a block (knowledge FRD, FR-34): the thread's anchor
// (Yjs relative positions) and quote come from the editor.
//
// The formatting bar passes the selection's anchor (lib/pages/anchors.ts,
// selectionAnchor); a block's menu passes the block with no relative
// positions. Choosing it opens the comments panel with a new thread showing
// the quote, ready for its first comment.
export type CommentActionProps = { pageId: string; blockId: string | null; quote: string; anchorStart: string | null; anchorEnd: string | null; onDone?: () => void; role?: "menuitem" };

export function CommentAction({ pageId, blockId, quote, anchorStart, anchorEnd, onDone, role }: CommentActionProps) {
  const ranged = Boolean(anchorStart && anchorEnd);
  // A range needs its text; a block comment needs its block.
  const usable = ranged ? Boolean(quote.trim()) : Boolean(blockId);
  return <button
    type="button"
    role={role}
    tabIndex={role ? -1 : undefined}
    disabled={!usable}
    onMouseDown={(event) => event.preventDefault()}
    onClick={() => {
      commentStore(pageId).startDraft({ blockId, quote: quote.trim(), anchorStart: ranged ? anchorStart : null, anchorEnd: ranged ? anchorEnd : null });
      onDone?.();
    }}
    className="inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50"
  >
    <MessageSquarePlus size={15} aria-hidden="true" />
    Comment
  </button>;
}
