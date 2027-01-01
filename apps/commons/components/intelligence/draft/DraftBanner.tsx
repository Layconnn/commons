"use client";

import { Sparkles } from "lucide-react";
import { draftedLabel } from "@/lib/ai/labels";
import { useStoredDraftCount } from "./useDecisionDraft";

// "Drafted with AI from 23 replies. Check every field before proposing." at
// the top of a create flow prefilled from a draft (H6 FRD, F5.3, FR-34). The
// count comes from the draft this tab kept (sessionStorage, draft:<token>);
// without it (another tab, expired) there is no banner and no prefill.
export function DraftBanner({ draftToken }: { draftToken: string | null }) {
  // The server render has no sessionStorage: nothing until the client reads it.
  const count = useStoredDraftCount(draftToken);
  if (count === null) return null;
  return <p role="note" className="flex items-start gap-2.5 rounded-[10px] border-l-2 border-brand-link bg-surface-subtle px-3.5 py-2.5 text-sm leading-6 text-text-primary">
    <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md bg-surface-active px-1.5 py-px font-mono text-[11px] font-medium tracking-[0.04em] text-text-secondary">
      <Sparkles size={11} aria-hidden="true" className="text-brand-link" />AI
    </span>
    <span className="min-w-0">{draftedLabel(count)}</span>
  </p>;
}
