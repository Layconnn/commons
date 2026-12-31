// After a decision proposed from a page commits (knowledge FRD, FR-30, FR-66):
// the server inserts an embed of it right after the source block, also on
// Locked pages, through editPageDoc(pageId, actor, insertBlockAfter(...)); if
// the block is gone, at the end of the page.
//
// Cross-row stub (row 1): row 5 replaces the body. Until then nothing is inserted.
export type DecisionFromPage = {
  id: string;
  workspaceId: string;
  sourcePageId: string;
  sourcePageBlockId: string | null;
  createdById: string | null;
};

export async function afterDecisionFromPage(decision: DecisionFromPage): Promise<void> {
  void decision;
}
