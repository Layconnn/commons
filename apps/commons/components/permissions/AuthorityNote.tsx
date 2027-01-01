"use client";

// By what authority a decision was finalized, after the name on its stamp
// (H7 FR-18): "(Admin)", "(Architecture team grant)". Row 3 replaces this
// body with authorityLabel and the workspace's teams.
export function AuthorityNote({ workspaceId, authority }: {
  workspaceId: string;
  // "role:ADMIN", "grant:person" or "grant:team:<id>"; null before H7.
  authority: string | null | undefined;
}) {
  void workspaceId; void authority;
  return null;
}
