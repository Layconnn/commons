"use client";

import type { CitedText as CitedTextValue, SourceView } from "@repo/validators/intelligence";

// Model text as plain text with numbered citation links named
// "Source n: <title>" (H6 FRD, FR-11, FR-12, NFR-5). No Markdown, no HTML, no
// auto-linked URLs; links only from the sources Commons built.
// Row 1 stub with the final props: renders nothing. Row 2 fills it.
export function CitedText({ value, sources, as = "p" }: { value: CitedTextValue; sources: SourceView[]; as?: "p" | "li" | "span" }) {
  void value;
  void sources;
  void as;
  return null;
}
