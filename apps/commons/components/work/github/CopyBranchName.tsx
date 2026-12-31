"use client";

// Copy branch name (work FRD, FR-55): "com-42-add-search-index"
// (lib/work/keys.ts branchName).
//
// Cross-row stub (row 1): row 7 replaces the body. Until then it renders nothing.
export type CopyBranchNameProps = { prefix: string; number: number; title: string };

export function CopyBranchName({ prefix, number, title }: CopyBranchNameProps) {
  void prefix;
  void number;
  void title;
  return null;
}
