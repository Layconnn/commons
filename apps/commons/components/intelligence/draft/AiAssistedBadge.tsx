"use client";

import { Sparkles } from "lucide-react";

import { AI_COPY } from "@/lib/ai/labels";

// "AI-assisted draft" on a decision proposed from a draft (H6 FRD, FR-35).
// The server sets aiAssisted only with a draft token for that member and
// source; the record's decision.* notices refresh it in other tabs.
export function AiAssistedBadge({ aiAssisted }: { aiAssisted: boolean | null | undefined }) {
  if (!aiAssisted) return null;
  return <span
    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border-subtle bg-surface-subtle px-1.5 py-px text-[11px] font-medium text-text-secondary"
    title="Proposed from a draft made with AI. The proposer checked it before proposing."
  >
    <Sparkles size={11} aria-hidden="true" className="text-brand-link" />
    {AI_COPY.aiAssisted}
  </span>;
}
