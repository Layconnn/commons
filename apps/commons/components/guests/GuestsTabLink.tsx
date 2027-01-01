"use client";

// A link to the Guests page for people who can invite guests (H7 FR-26):
// "Guests" on the Members page, "Guest invites" beside the invite links.
// Row 4 replaces this body.
export function GuestsTabLink({ workspaceId, kind }: { workspaceId: string; kind: "guests" | "invites" }) {
  void workspaceId; void kind;
  return null;
}
