"use client";

// Filters a list by owning team (H7 FR-12). Row 2 replaces this body:
// decisions use a labelled select, tasks a listbox menu like their neighbours.
export function TeamFilter({ workspaceId, value, onChange, variant }: {
  workspaceId: string;
  // A team's id, or "none" for items no team owns.
  value: string | undefined;
  onChange: (team: string | undefined) => void;
  variant: "decisions" | "tasks";
}) {
  void workspaceId; void value; void onChange; void variant;
  return null;
}
