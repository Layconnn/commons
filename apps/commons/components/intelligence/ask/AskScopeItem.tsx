"use client";

import type { AskScopeKind } from "@repo/validators/intelligence";

// "Ask about this decision / page / channel" (H6 FRD, F4.1, FR-25, FR-26):
// opens Ask with the scope filled. variant "menu" is a menu item; "button"
// a header button.
// Row 1 stub with the final props: renders nothing. Row 3 fills it.
export function AskScopeItem({ workspaceId, kind, id, label, variant = "menu" }: {
  workspaceId: string;
  kind: AskScopeKind;
  id: string;
  // The scope's name for the chip ("Use Postgres for search", "#product").
  label?: string;
  variant?: "menu" | "button";
}) {
  void workspaceId;
  void kind;
  void id;
  void label;
  void variant;
  return null;
}
