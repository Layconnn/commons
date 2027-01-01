"use client";

import { AI_COPY } from "@/lib/ai/labels";

// The small label under AI output: "AI answer. Check the sources." (H6 FRD,
// States and copy), or the summary and draft variants. A small "AI" tag in
// the normal text colours, never a different font (H6 TDD, Client).
export function AiLabel({ text = AI_COPY.answerLabel }: { text?: string }) {
  return <p className="m-0 flex flex-wrap items-center gap-2 text-sm text-text-secondary">
    <span className="rounded-sm border border-control-border px-1.5 text-xs font-semibold text-text-primary">AI</span>
    <span>{text}</span>
  </p>;
}
