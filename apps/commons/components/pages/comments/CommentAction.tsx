"use client";

// "Comment" on a selection or a block (knowledge FRD, FR-34): the thread's anchor
// (Yjs relative positions) and quote come from the editor.
//
// Cross-row stub (row 1): row 6 replaces the body. Until then it renders nothing.
export type CommentActionProps = { pageId: string; blockId: string | null; quote: string; anchorStart: string | null; anchorEnd: string | null; onDone?: () => void };

export function CommentAction({ pageId, blockId, quote, anchorStart, anchorEnd, onDone }: CommentActionProps) {
  void pageId;
  void blockId;
  void quote;
  void anchorStart;
  void anchorEnd;
  void onDone;
  return null;
}
