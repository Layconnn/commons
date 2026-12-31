"use client";

// The formatting bar over a selection (knowledge FRD, FR-13, F5): marks, link,
// and the actions other rows add (slot list below). On phones it sits above
// the keyboard (NFR-5).
//
// Cross-row stub (row 1): row 3 replaces the body and keeps the slot list.
// Until then it renders nothing.
export type FormatBarProps = {
  workspaceId: string;
  pageId: string;
  // The selected block and text, for the actions below.
  blockId: string | null;
  quote: string;
  isPrivate: boolean;
};

export function FormatBar({ workspaceId, pageId, blockId, quote, isPrivate }: FormatBarProps) {
  void workspaceId;
  void pageId;
  void blockId;
  void quote;
  void isPrivate;
  return null;
  // H4 slots (format bar actions): knowledge rows replace their own placeholder with one line.
  // H4 row 5: <ProposeDecisionAction workspaceId={workspaceId} pageId={pageId} blockId={blockId} quote={quote} isPrivate={isPrivate} />
  // H4 row 6: <CommentAction pageId={pageId} blockId={blockId} quote={quote} anchorStart={anchor.start} anchorEnd={anchor.end} />
  // /H4 slots
}
