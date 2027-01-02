"use client";

import { authorityLabel } from "@/lib/enterprise/authority";

// By what authority a decision was finalized, after the name on its stamp
// (H7 FR-18): "(Admin)", "(Architecture team grant)". Nothing for decisions
// finalized before authority was recorded.
export function AuthorityNote({ authority, team }: {
  // "role:ADMIN", "grant:person" or "grant:team:<id>"; null before H7.
  authority: string | null | undefined;
  team?: { id: string; name: string } | null;
}) {
  const label = authorityLabel(authority, team ? [team] : []);
  return label ? <> ({label})</> : null;
}
