"use client";

// The small label under AI output: "AI answer. Check the sources." (H6 FRD,
// States and copy), or the summary and draft variants.
// Row 1 stub with the final props: renders nothing. Row 2 fills it.
export function AiLabel({ text }: { text?: string }) {
  void text;
  return null;
}
