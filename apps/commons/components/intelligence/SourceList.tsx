"use client";

import { FileText, Hash, MessageSquare, MessagesSquare, Scale, type LucideIcon } from "lucide-react";
import { useId, useState } from "react";

import type { SourceType, SourceView } from "@repo/validators/intelligence";
import { AI_COPY, SOURCE_TYPE_LABELS } from "@/lib/ai/labels";

// The numbered sources of an answer, brief, draft or check (H6 FRD, F4.2,
// FR-30): type icon with its label, title, place, date and link, and the
// free-terms notice when private sources were left out. Folds under
// "Sources (n)" on phones (NFR-6).

const ICONS: Record<SourceType, LucideIcon> = { decision: Scale, discussion: MessagesSquare, comment: MessageSquare, message: Hash, page: FileText };

// Source dates travel as YYYY-MM-DD (a calendar day) or a full timestamp.
export function sourceDate(value: string): string {
  const dayOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = new Date(dayOnly ? `${value}T12:00:00Z` : value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", ...(dayOnly ? { timeZone: "UTC" } : {}) }).format(date);
}

export function SourceList({ sources, skippedPrivate = 0 }: { sources: SourceView[]; skippedPrivate?: number }) {
  const titleId = useId();
  const listId = useId();
  const [open, setOpen] = useState(false);
  if (!sources.length && skippedPrivate <= 0) return null;
  const sorted = [...sources].sort((a, b) => a.n - b.n);
  return <section aria-labelledby={titleId} className="min-w-0">
    <div className="flex items-center justify-between gap-3">
      <h3 id={titleId} className="type-canopy-label m-0">Sources ({sorted.length})</h3>
      {sorted.length ? <button type="button" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((value) => !value)}
        className="min-h-9 rounded-[9px] px-2.5 text-xs font-medium text-brand-link hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring sm:hidden">
        {open ? "Hide sources" : "Show sources"}
      </button> : null}
    </div>
    {sorted.length ? <ol id={listId} className={`m-0 mt-2.5 list-none space-y-1 p-0 ${open ? "block" : "hidden"} sm:block`}>
      {sorted.map((source) => {
        const Icon = ICONS[source.type];
        const meta = [source.place, sourceDate(source.date), source.author].filter(Boolean).join(" · ");
        return <li key={source.n} className="flex min-w-0 items-start gap-2.5 rounded-[10px] px-2 py-2 hover:bg-surface-subtle">
          <span aria-hidden="true" className="mt-0.5 inline-grid min-w-[1.375rem] place-items-center rounded-[5px] bg-callout px-1 font-mono text-[11px] leading-[1.125rem] text-brand-link">{source.n}</span>
          <span className="min-w-0 flex-1">
            <a href={source.href} className="block text-sm font-medium text-text-primary underline-offset-4 wrap-anywhere hover:text-brand-link hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">
              <span className="sr-only">Source {source.n}: </span>{source.title}
            </a>
            <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-text-muted">
              <span className="inline-flex items-center gap-1 text-text-secondary"><Icon size={12} aria-hidden="true" />{SOURCE_TYPE_LABELS[source.type].label}</span>
              {meta ? <span className="wrap-anywhere">· {meta}</span> : null}
            </span>
          </span>
        </li>;
      })}
    </ol> : null}
    {skippedPrivate > 0 ? <p className="m-0 mt-2.5 rounded-[10px] border-l-2 border-attention bg-surface-subtle px-3 py-2 text-xs leading-5 text-text-secondary">{AI_COPY.freeTermsPrivate}</p> : null}
  </section>;
}
