"use client";

import { Link2, Search } from "lucide-react";
import { useEffect, useId, useState, type KeyboardEvent } from "react";

import { usePremiseSearch } from "@/hooks/usePremiseActions";
import { useFocusNext } from "./focus";
import { premiseCode, premiseDay } from "./words";

// "Link a public premise" (Public Premises FR-29, F7): a button that opens a
// search of the published premises in place. Only what is typed in the search
// box itself is sent. Linking one that is no longer true says so first.

export type PickedPremise = { number: number; statement: string; answer: "HOLDS" | "NO_LONGER" };
type Row = PickedPremise & { changedOn: Date | string | null; seenOn: string | null };

const SEARCH_DELAY_MS = 250;
const button = "inline-flex min-h-8 items-center gap-1.5 rounded-sm text-xs font-medium text-brand-link underline decoration-1 underline-offset-4 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-60 max-sm:min-h-11";

// "No longer true since 30 April 2026", "No longer true, seen on 1 January 2027".
export function answerWords({ answer, changedOn, seenOn }: { answer: "HOLDS" | "NO_LONGER"; changedOn: Date | string | null; seenOn?: string | null }): string {
  if (answer === "HOLDS") return "Still true";
  if (changedOn) return `No longer true since ${premiseDay(new Date(changedOn).toISOString())}`;
  return seenOn ? `No longer true, seen on ${premiseDay(seenOn)}` : "No longer true";
}

function Picker({ id, taken, note, onPick, onClose }: { id: string; taken: ReadonlySet<number>; note?: string; onPick: (premise: PickedPremise) => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text]);
  const search = usePremiseSearch(query);
  const rows: Row[] = search.data?.items ?? [];
  const more = (search.data?.total ?? 0) - rows.length;
  const onKeyDown = (event: KeyboardEvent) => {
    // Escape closes this, not the dialog around it. Enter never sends the form.
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
    if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
  };
  return <div role="group" aria-label="Link a public premise" onKeyDown={onKeyDown} className="mt-1.5 min-w-0 rounded-xl border border-border-subtle bg-surface-subtle p-3">
    <label htmlFor={`${id}-search`} className="block text-xs font-medium text-text-primary">Search public premises</label>
    <div className="relative mt-1.5">
      <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
      <input id={`${id}-search`} type="text" autoComplete="off" value={text} maxLength={100} placeholder="Redis, Node 20 or P-0060" onChange={(event) => setText(event.target.value)}
        className="min-h-10 w-full min-w-0 rounded-lg border border-control-border bg-surface pl-9 pr-3 text-sm text-text-primary placeholder:text-text-muted max-sm:min-h-11" />
    </div>
    {note ? <p className="mt-2 text-xs leading-5 text-text-secondary">{note}</p> : null}
    <p role="status" className={search.error || (search.data && !rows.length) || search.isLoading ? "mt-2 text-sm text-text-secondary" : "sr-only"}>
      {search.error ? "The premises could not be loaded. Try again in a moment." : search.isLoading ? "Looking…" : rows.length ? `${search.data!.total} found.` : query ? "No public premise matches this." : "No premise is published yet."}
    </p>
    {rows.length ? <ul className="mt-2 max-h-64 divide-y divide-border-subtle overflow-y-auto rounded-lg border border-border-subtle bg-surface">
      {rows.map((row) => <li key={row.number}>
        <button type="button" disabled={taken.has(row.number)} onClick={() => onPick({ number: row.number, statement: row.statement, answer: row.answer })}
          className="flex min-h-11 w-full min-w-0 flex-col items-start gap-0.5 px-3 py-2 text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-60">
          <span className="wrap-anywhere text-sm text-text-primary">{row.statement}</span>
          <span className="text-xs text-text-secondary">{premiseCode(row.number)} · {taken.has(row.number) ? "Already linked" : answerWords(row)}</span>
        </button>
      </li>)}
    </ul> : null}
    {rows.length && more > 0 ? <p className="mt-2 text-xs text-text-muted">{more} more. Type to narrow it down.</p> : null}
    <button type="button" onClick={onClose} className={`${button} mt-1`}>Close</button>
  </div>;
}

export function LinkPremise({ label = "Link a public premise", of, taken, note, disabled = false, onPick }: {
  label?: string;
  // What it is for, read out after the label: "reason 2".
  of?: string;
  // Numbers this decision is already linked to (one reason for each premise).
  taken: ReadonlySet<number>;
  // What linking does here, when that needs saying.
  note?: string;
  disabled?: boolean;
  onPick: (premise: PickedPremise) => void;
}) {
  const id = useId();
  const focusNext = useFocusNext();
  const [open, setOpen] = useState(false);
  const close = () => { setOpen(false); focusNext(`${id}-open`); };
  return <div className="min-w-0">
    <button type="button" id={`${id}-open`} disabled={disabled} aria-expanded={open} onClick={() => { setOpen(!open); if (!open) focusNext(`${id}-search`); }} className={button}>
      <Link2 size={13} aria-hidden="true" />{label}{of ? <span className="sr-only"> to {of}</span> : null}
    </button>
    {open ? <Picker id={id} taken={taken} note={note} onClose={close} onPick={(premise) => { close(); onPick(premise); }} /> : null}
  </div>;
}
