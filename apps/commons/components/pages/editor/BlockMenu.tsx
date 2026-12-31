"use client";

// A block's handle menu (knowledge FRD, FR-16): Turn into, Duplicate, Move up,
// Move down, Copy link to block, Delete, and the actions other rows add (slot
// list below). Every action is keyboard reachable and announced.
//
// Cross-row stub (row 1): row 3 replaces the body and keeps the slot list.
// Until then it renders nothing.
export type BlockMenuProps = {
  workspaceId: string;
  pageId: string;
  blockId: string;
  // The block's text, the quote for the actions below.
  text: string;
  isPrivate: boolean;
  onClose: () => void;
};

export function BlockMenu({ workspaceId, pageId, blockId, text, isPrivate, onClose }: BlockMenuProps) {
  void workspaceId;
  void pageId;
  void blockId;
  void text;
  void isPrivate;
  void onClose;
  return null;
  // H4 slots (block menu actions): knowledge rows replace their own placeholder with one line.
  // H4 row 5: <ProposeDecisionAction workspaceId={workspaceId} pageId={pageId} blockId={blockId} quote={text} isPrivate={isPrivate} onDone={onClose} />
  // H4 row 6: <CommentAction pageId={pageId} blockId={blockId} quote={text} anchorStart={null} anchorEnd={null} onDone={onClose} />
  // /H4 slots
}
