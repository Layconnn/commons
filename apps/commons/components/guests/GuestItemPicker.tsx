"use client";

import { FileText, Hash, Lock, Plus, Scale, Search } from "lucide-react";
import { useId, useState } from "react";

import { GUEST_GRANT_KINDS, type GuestGrantKind, type GuestGrantTarget } from "@repo/validators/enterprise";
import { useDebounced } from "@/hooks/useDebounced";
import { useGrantTargets } from "@/hooks/useGuests";

import { KIND_HEADING } from "./guestUI";

const KIND_ICON = { CHANNEL: Hash, PAGE: FileText, DECISION: Scale } as const;

export function KindIcon({ kind, isPrivate = false, className = "size-4" }: { kind: GuestGrantKind; isPrivate?: boolean; className?: string }) {
  const Icon = kind === "CHANNEL" && isPrivate ? Lock : KIND_ICON[kind];
  return <Icon aria-hidden="true" className={`shrink-0 text-text-muted ${className}`} strokeWidth={1.8} />;
}

// Finds channels, pages and decisions to share with a guest (FR-21, FR-22):
// what the viewer can open, newest first, by name. Anything already shared
// is left out.
export function GuestItemPicker({ workspaceId, label = "What to share", taken, disabled = false, onPick }: {
  workspaceId: string;
  label?: string;
  // `${kind}:${id}` of what is shared already.
  taken: ReadonlySet<string>;
  disabled?: boolean;
  onPick: (target: GuestGrantTarget) => void;
}) {
  const searchId = useId();
  const [text, setText] = useState("");
  const targets = useGrantTargets(workspaceId, useDebounced(text.trim().slice(0, 100), 180));
  const open = (targets.data ?? []).filter((target) => !taken.has(`${target.kind}:${target.id}`));
  return <div>
    <label htmlFor={searchId} className="block text-sm font-semibold text-text-primary">{label}</label>
    <div className="mt-1.5 flex min-h-10 items-center gap-2 rounded-sm border border-control-border bg-surface px-3 focus-within:border-focus-ring focus-within:ring-2 focus-within:ring-focus-ring/25 pointer-coarse:min-h-11">
      <Search size={15} aria-hidden="true" className="shrink-0 text-text-muted" />
      <input id={searchId} value={text} maxLength={100} autoComplete="off" spellCheck={false} placeholder="Search channels, pages and decisions" disabled={disabled}
        onChange={(event) => setText(event.target.value)} className="canopy-inset h-10 w-full min-w-0 bg-transparent text-sm text-text-primary placeholder:text-text-muted !outline-none" />
    </div>
    <div role="group" aria-label="Items you can share" className="mt-2 max-h-60 overflow-y-auto rounded-sm border border-border">
      {GUEST_GRANT_KINDS.map((kind) => {
        const items = open.filter((target) => target.kind === kind);
        if (!items.length) return null;
        return <div key={kind} className="border-t border-border first:border-t-0">
          <p className="m-0 bg-surface-subtle px-3 py-1.5 text-xs font-semibold text-text-secondary">{KIND_HEADING[kind]}</p>
          <ul>
            {items.map((target) => <li key={target.id}>
              <button type="button" disabled={disabled} onClick={() => onPick(target)}
                className="flex min-h-11 w-full items-center gap-2.5 px-3 py-1.5 text-left text-sm text-text-primary hover:bg-surface-hover focus-visible:outline-[3px] focus-visible:-outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-60">
                <KindIcon kind={kind} isPrivate={target.private} />
                {/* The name is the text that shows, after "Share" (WCAG 2.5.3). */}
                <span className="min-w-0 flex-1">
                  <span className="sr-only">Share </span>
                  <span className="block truncate">{target.title}</span>{" "}
                  {target.subtitle || target.private ? <span className="block truncate text-xs text-text-muted">{[target.private ? "Private" : null, target.subtitle].filter(Boolean).join(" · ")}</span> : null}
                </span>
                <Plus size={15} aria-hidden="true" className="shrink-0 text-text-muted" />
              </button>
            </li>)}
          </ul>
        </div>;
      })}
      {targets.isLoading ? <p role="status" className="px-3 py-3.5 text-sm text-text-muted">Looking…</p>
        : targets.error ? <p role="alert" className="px-3 py-3.5 text-sm text-danger">Could not load what you can share. Try typing again.</p>
          : !open.length ? <p className="px-3 py-3.5 text-sm text-text-muted">{text.trim() ? "Nothing matches." : "Nothing else to share."}</p> : null}
    </div>
  </div>;
}
