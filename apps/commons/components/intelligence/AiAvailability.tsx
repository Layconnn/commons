"use client";

import type { ReactNode } from "react";

import type { AiFeature } from "@repo/validators/intelligence";

// One AI entry point's availability (H6 FRD, FR-1): its children only when AI
// is ready; otherwise exactly one state ("AI isn't set up on this server.",
// "AI is off in <workspace>.", paused, limit reached, busy), and nothing at
// all when the member hides AI features.
// Row 1 stub with the final props: renders its children. Row 2 fills it.
export function AiAvailability({ workspaceId, feature, compact = false, children }: {
  workspaceId: string;
  feature: AiFeature;
  // A one-line notice for menus and buttons instead of the panel.
  compact?: boolean;
  children: ReactNode;
}) {
  void workspaceId;
  void feature;
  void compact;
  return <>{children}</>;
}
