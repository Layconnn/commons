"use client";

import { CircleAlert } from "lucide-react";
import { useId, useState, type KeyboardEvent } from "react";

import { Button } from "@/components/ui/Button";
import { useFocusNext } from "./focus";
import { RELY_NOTE_MAX, type NoticeAnswer, type NoticeEntry } from "./types";
import { noticeWords, premiseCode } from "./words";

// One public premise that is no longer true, beside the words that rely on it
// (Public Premises FR-59, FR-60). It advises: nothing here blocks the form, and
// it never takes focus by itself. Also fits a saved record, without `onChange`
// and with `canAnswer={false}` for people who may only read it.

const quiet = "inline-flex min-h-8 items-center rounded-sm text-text-secondary underline decoration-1 underline-offset-4 hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-60 max-sm:min-h-11";
const choice = "!border-control-border max-sm:min-h-11";

function Source({ entry }: { entry: NoticeEntry }) {
  return <span className="text-text-secondary">Source: {entry.sourceUrl.startsWith("https://")
    ? <a href={entry.sourceUrl} target="_blank" rel="noopener noreferrer" className="rounded-sm text-brand-link underline decoration-1 underline-offset-4 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring">{entry.sourceName}<span className="sr-only"> (opens in a new tab)</span></a>
    : entry.sourceName}. <span className="whitespace-nowrap">{premiseCode(entry.number)}</span></span>;
}

export function PremiseNotice({ entry, answer, draft, savedDraft = "", onChange, onAnswer, onDraft, canAnswer = true }: {
  entry: NoticeEntry;
  answer: NoticeAnswer | null;
  // The note being written, or null while its box is closed. `savedDraft` is what it opens with.
  draft: string | null;
  savedDraft?: string;
  // "Change it": moves the cursor to the matched words. Left out where there is no text to change.
  onChange?: () => void;
  onAnswer: (answer: NoticeAnswer | null) => void;
  onDraft: (text: string | null) => void;
  canAnswer?: boolean;
}) {
  const id = useId();
  const focusNext = useFocusNext();
  const [empty, setEmpty] = useState(false);
  const { headline, rest } = noticeWords(entry);

  const save = () => {
    const note = draft?.trim();
    if (!note) { setEmpty(true); focusNext(`${id}-note`); return; }
    setEmpty(false);
    onAnswer({ answer: "RELIED", note });
    focusNext(`${id}-again`);
  };
  const close = () => { setEmpty(false); onDraft(null); focusNext(`${id}-rely`); };
  const onNoteKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    // Enter saves the note, and never submits the form around it. Escape closes the box, not the dialog.
    if (event.key === "Enter") { event.preventDefault(); save(); }
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
  };
  const again = () => { onAnswer(null); focusNext(`${id}-rely`); };

  if (answer?.answer === "NOT_ABOUT") {
    return <p className="flex flex-wrap items-center gap-x-2 text-xs leading-5 text-text-muted">
      <span>Not about {premiseCode(entry.number)}. Hidden for this decision.</span>
      {canAnswer ? <button type="button" id={`${id}-again`} onClick={again} className={quiet}>Undo<span className="sr-only"> for {premiseCode(entry.number)}</span></button> : null}
    </p>;
  }

  return <div role="group" aria-labelledby={`${id}-title`} className="canopy-fade min-w-0 rounded-r-lg border-l-4 border-[color:var(--pier-broken,var(--editorial-coral))] bg-attention-soft px-3.5 py-3 text-sm leading-6 text-text-primary">
    <div className="flex min-w-0 gap-2.5">
      <CircleAlert size={17} aria-hidden="true" className="mt-[3px] shrink-0 text-attention-text" />
      <div className="min-w-0 flex-1 wrap-anywhere">
        <p><strong id={`${id}-title`} className="font-semibold">{headline}</strong>{rest} <Source entry={entry} /></p>
        {answer ? <>
          <p className="mt-2 border-t border-[color:var(--pier-broken,var(--editorial-coral))] pt-2"><strong className="font-semibold">No longer true, and relied on anyway.</strong> {answer.by ?? "You"}: {answer.note}</p>
          {canAnswer ? <button type="button" id={`${id}-again`} onClick={again} className={`${quiet} mt-1 text-xs`}>Change answer</button> : null}
        </> : canAnswer && draft !== null ? <div className="mt-3">
          <label htmlFor={`${id}-note`} className="block font-medium">Why is it still right to rely on this?</label>
          <textarea id={`${id}-note`} rows={2} value={draft} maxLength={RELY_NOTE_MAX} aria-required="true" aria-invalid={empty || undefined} aria-describedby={empty ? `${id}-note-error` : undefined}
            onChange={(event) => { setEmpty(false); onDraft(event.target.value.replace(/\r?\n/g, " ")); }} onKeyDown={onNoteKey}
            className="mt-1.5 block w-full resize-y rounded-lg border border-control-border bg-surface px-3 py-2 text-sm text-text-primary" />
          {empty ? <p id={`${id}-note-error`} role="alert" className="mt-1 text-danger">Write a few words, or cancel.</p> : null}
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" variant="primary" className="max-sm:min-h-11" onClick={save}>Save</Button>
            <Button size="sm" variant="ghost" className="max-sm:min-h-11" onClick={close}>Cancel</Button>
          </div>
        </div> : canAnswer ? <div className="mt-2.5 flex flex-wrap gap-2">
          {onChange ? <Button size="sm" className={choice} onClick={onChange}>Change it</Button> : null}
          <Button size="sm" id={`${id}-rely`} className={choice} onClick={() => { onDraft(savedDraft); focusNext(`${id}-note`); }}>Rely on it anyway</Button>
          <Button size="sm" className={choice} onClick={() => { onAnswer({ answer: "NOT_ABOUT" }); focusNext(`${id}-again`); }}>Not about this</Button>
        </div> : null}
      </div>
    </div>
  </div>;
}
