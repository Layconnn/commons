"use client";

import { AlertTriangle, Check, CloudOff, Loader2 } from "lucide-react";

import { SAVE_STATE_COPY, type SaveState as SaveStateValue } from "@/lib/pages/labels";

// The save state (knowledge FRD, FR-20, FR-21, "States and copy"): "Saved",
// "Saving…", "Offline. Changes are kept in this tab." and "Not saved. Retry"
// with the reason. Saved and Saving change often and are not announced; the
// editor announces going offline and refusals politely.
export function SaveState({ state, problem, onRetry }: { state: SaveStateValue; problem: string | null; onRetry: () => void }) {
  if (state === "refused") {
    return <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-danger" data-save-state={state}>
      <AlertTriangle size={14} aria-hidden="true" className="shrink-0" />
      <button type="button" onClick={onRetry} className="font-medium underline decoration-dotted underline-offset-2 hover:decoration-solid focus-visible:outline-2 focus-visible:outline-focus-ring">{SAVE_STATE_COPY.refused}</button>
      {problem ? <span className="text-text-secondary">{problem}</span> : null}
    </span>;
  }
  if (state === "offline") {
    return <span className="inline-flex min-w-0 items-center gap-2 text-text-secondary" data-save-state={state}>
      <CloudOff size={14} aria-hidden="true" className="shrink-0" />
      <span>{SAVE_STATE_COPY.offline}</span>
      <button type="button" onClick={onRetry} className="font-medium text-brand-link underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">Retry now</button>
    </span>;
  }
  return <span className="inline-flex items-center gap-1.5 text-text-muted" data-save-state={state}>
    {state === "saving" ? <Loader2 size={13} aria-hidden="true" className="animate-spin motion-reduce:animate-none" /> : <Check size={13} aria-hidden="true" />}
    <span>{SAVE_STATE_COPY[state]}</span>
  </span>;
}
