"use client";

// "Needs you" actions on a page to review (knowledge FRD, FR-60): verify again or open it.
//
// Cross-row stub (row 1): row 10 replaces the body. Until then it renders nothing.
export type VerifyNeedActionsProps = { pageId: string; title: string };

export function VerifyNeedActions({ pageId, title }: VerifyNeedActionsProps) {
  void pageId;
  void title;
  return null;
}
