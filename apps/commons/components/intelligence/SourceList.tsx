"use client";

import type { SourceView } from "@repo/validators/intelligence";

// The numbered sources of an answer, brief, draft or check (H6 FRD, F4.2,
// FR-30): type icon with its label, title, place, date and link, and the
// free-terms notice when private sources were left out. Folds under
// "Sources (n)" on phones (NFR-6).
// Row 1 stub with the final props: renders nothing. Row 2 fills it.
export function SourceList({ sources, skippedPrivate = 0 }: { sources: SourceView[]; skippedPrivate?: number }) {
  void sources;
  void skippedPrivate;
  return null;
}
