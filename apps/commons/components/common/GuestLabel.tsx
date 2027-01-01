"use client";

// The "Guest" label beside a guest's name (H7 FR-24): a small outlined chip
// with the word, never colour alone. Row 4 replaces this body and adds the
// flag to the author shapes the queries return.
export function GuestLabel({ workspaceId, member }: {
  workspaceId?: string;
  // A person's id, and whether they are a guest here when the query says so.
  member: { id?: string | null; guest?: boolean } | null | undefined;
}) {
  void workspaceId; void member;
  return null;
}
