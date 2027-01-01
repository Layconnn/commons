"use client";

import { ChevronDown } from "lucide-react";
import { useState } from "react";
import type { PremiseDraft } from "@repo/validators/premise";

import { premiseNumber } from "@/lib/premises/name";
import { answerLine, DraftReader } from "./DraftReader";
import { AnswerPill } from "./shared";

// The facts waiting for the curator, one open at a time. There is no way to
// publish several (FR-27).
const headerId = (number: number) => `draft-${number}`;

export function Drafts({ drafts, onMessage }: { drafts: PremiseDraft[]; onMessage: (message: string) => void }) {
  const [open, setOpen] = useState<number | null>(null);
  const groups = [
    { title: "Ready to read", note: null, items: drafts.filter((draft) => !draft.sentBack && !draft.blocked) },
    { title: "Waiting for daily checks", note: "These are still true. They can be published once something watches them every day.", items: drafts.filter((draft) => !draft.sentBack && draft.blocked) },
    { title: "Sent back", note: "These wait for a new text.", items: drafts.filter((draft) => draft.sentBack) },
  ].filter((group) => group.items.length);

  // The fact leaves its list, so the keyboard goes on to the next one.
  const done = (group: PremiseDraft[], number: number) => (message: string) => {
    const index = group.findIndex((draft) => draft.number === number);
    const next = group[index + 1] ?? group[index - 1];
    setOpen(null);
    onMessage(message);
    document.getElementById(next ? headerId(next.number) : "drafts-heading")?.focus();
  };

  return <>{groups.map((group) => <div key={group.title} className="mt-6 min-w-0">
    <h3 className="m-0 text-base font-semibold text-text-primary">{group.title} <span className="font-normal text-text-muted">({group.items.length})</span></h3>
    {group.note ? <p className="mt-1 text-sm text-text-muted">{group.note}</p> : null}
    <ul aria-label={group.title} className="m-0 mt-3 list-none border border-border bg-surface p-0">
      {group.items.map((draft) => {
        const expanded = open === draft.number;
        const panel = `${headerId(draft.number)}-panel`;
        return <li key={draft.number} className="min-w-0 border-t border-border first:border-t-0">
          <button type="button" id={headerId(draft.number)} aria-expanded={expanded} aria-controls={expanded ? panel : undefined} onClick={() => setOpen(expanded ? null : draft.number)}
            className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 px-4 py-3.5 text-left hover:bg-surface-hover sm:grid-cols-[5rem_minmax(0,1fr)_auto_auto] sm:px-6 pointer-coarse:min-h-11">
            <span className="text-sm text-text-muted max-sm:col-span-2">{premiseNumber(draft.number)}{draft.published ? <span className="sm:block"><span className="sm:hidden"> · </span>New text</span> : null}</span>
            <span className="min-w-0 font-semibold text-text-primary wrap-anywhere">{draft.statement}</span>
            <span className="max-sm:col-start-1"><AnswerPill answer={draft.answer} /><span className="sr-only">. {answerLine(draft)}</span></span>
            <ChevronDown size={18} aria-hidden="true" className={`text-text-muted transition-transform duration-150 motion-reduce:transition-none max-sm:col-start-2 max-sm:row-start-2 ${expanded ? "rotate-180" : ""}`} />
          </button>
          {expanded ? <div id={panel} role="region" aria-labelledby={headerId(draft.number)}><DraftReader draft={draft} onDone={done(group.items, draft.number)} /></div> : null}
        </li>;
      })}
    </ul>
  </div>)}</>;
}
