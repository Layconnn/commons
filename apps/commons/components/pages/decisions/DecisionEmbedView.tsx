"use client";

// The decision embed's node view (knowledge FRD, FR-28): the live record card,
// "Superseded by …" or "This decision was deleted".
//
// Cross-row stub (row 1): row 5 replaces the body. Until then it renders nothing.
export type DecisionEmbedViewProps = { workspaceId: string; pageId: string; decisionId: string | null; selected?: boolean };

export function DecisionEmbedView({ workspaceId, pageId, decisionId, selected }: DecisionEmbedViewProps) {
  void workspaceId;
  void pageId;
  void decisionId;
  void selected;
  return null;
}
