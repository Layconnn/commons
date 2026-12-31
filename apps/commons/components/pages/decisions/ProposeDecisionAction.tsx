"use client";

// "Propose decision" from a selection or a block (knowledge FRD, FR-30): opens the
// proposal form with the page, block and quote, warning on private pages.
//
// Cross-row stub (row 1): row 5 replaces the body. Until then it renders nothing.
export type ProposeDecisionActionProps = { workspaceId: string; pageId: string; blockId: string; quote: string; isPrivate: boolean; onDone?: () => void };

export function ProposeDecisionAction({ workspaceId, pageId, blockId, quote, isPrivate, onDone }: ProposeDecisionActionProps) {
  void workspaceId;
  void pageId;
  void blockId;
  void quote;
  void isPrivate;
  void onDone;
  return null;
}
