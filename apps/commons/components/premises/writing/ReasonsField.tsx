"use client";

import { Plus, Trash2 } from "lucide-react";
import { useId, type KeyboardEvent } from "react";

import { CHECKS_LIVE } from "@/lib/premises/release";
import { FieldNotices } from "./FieldNotices";
import { useFocusNext } from "./focus";
import { LinkPremise, type PickedPremise } from "./LinkPremise";
import { REASON_TEXT_MAX, REASONS_MAX, type Reason } from "./types";
import { reasonId, type PremiseNotices, type Watch } from "./usePremiseNotices";
import { premiseCode, premiseDay } from "./words";

// "What does this rest on?" in the proposal form (Public Premises FR-57,
// FR-64): up to ten reasons, each with the notices for its own words and, when
// it states a premise that still holds, one quiet offer to watch it. Until the
// daily checks run nobody watches anything, so nothing here offers or says it.

const link = "inline-flex min-h-8 items-center rounded-sm text-left text-brand-link underline decoration-1 underline-offset-4 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-60 max-sm:min-h-11";

export function WatchLine({ watch, onLink }: { watch: Watch; onLink: (premise: number | null) => void }) {
  const id = useId();
  const focusNext = useFocusNext();
  const holds = watch.entry?.answer === "HOLDS";
  const words = `${premiseCode(watch.number)}${holds && watch.entry?.until ? `, true until ${premiseDay(watch.entry.until)}` : ""}`;
  if (!watch.linked) {
    if (!CHECKS_LIVE) return null;
    return <p className="mt-1 text-xs leading-5"><button type="button" id={`${id}-watch`} onClick={() => { onLink(watch.number); focusNext(`${id}-stop`); }} className={link}>Watch this: {words}</button></p>;
  }
  return <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs leading-5 text-text-secondary">
    <span>{holds && CHECKS_LIVE ? "Watching" : "Linked to"} {words}</span>
    <button type="button" id={`${id}-stop`} onClick={() => { onLink(null); focusNext(`${id}-watch`); }} className={link}>{holds && CHECKS_LIVE ? "Stop watching" : "Unlink"}<span className="sr-only"> {premiseCode(watch.number)}</span></button>
  </p>;
}

// A reason's key only has to differ from the others in this form.
function nextKey(reasons: Reason[]): string {
  return String(reasons.reduce((highest, reason) => Math.max(highest, Number(reason.key) || 0), 0) + 1);
}

export function ReasonsField({ prefix, value, onChange, premises, disabled = false }: {
  prefix: string;
  value: Reason[];
  onChange: (reasons: Reason[]) => void;
  premises: PremiseNotices;
  disabled?: boolean;
}) {
  const focusNext = useFocusNext();
  const full = value.length >= REASONS_MAX;
  const addId = `${prefix}-reasons-add`;
  const update = (key: string, change: Partial<Reason>) => onChange(value.map((reason) => (reason.key === key ? { ...reason, ...change } : reason)));
  const add = () => {
    if (full) return;
    const key = nextKey(value);
    onChange([...value, { key, text: "", premise: null }]);
    focusNext(reasonId(prefix, key));
  };
  const taken = new Set(value.flatMap((reason) => (reason.premise !== null ? [reason.premise] : [])));
  // A link and "Not about this" say opposite things, and so do no link and
  // "Rely on it anyway": the later one counts.
  const link = (key: string, premise: number | null) => {
    const before = value.find((reason) => reason.key === key)?.premise ?? null;
    if (before !== null) premises.answer(before, null);
    if (premise !== null) premises.answer(premise, null);
    update(key, { premise });
  };
  const addLinked = ({ number, statement }: PickedPremise) => {
    if (full) return;
    premises.answer(number, null);
    onChange([...value, { key: nextKey(value), text: statement.slice(0, REASON_TEXT_MAX), premise: number }]);
  };
  const remove = (index: number) => {
    const premise = value[index]?.premise ?? null;
    if (premise !== null) premises.answer(premise, null);
    const left = value.filter((_, position) => position !== index);
    onChange(left);
    const neighbour = left[index] ?? left[index - 1];
    focusNext(neighbour ? `${reasonId(prefix, neighbour.key)}-remove` : addId);
  };
  // Enter goes to the next reason, and never submits the form.
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>, index: number) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    const next = value[index + 1];
    if (next) document.getElementById(reasonId(prefix, next.key))?.focus();
    else if (value[index]?.text.trim()) add();
  };

  return <fieldset disabled={disabled} aria-describedby={`${prefix}-reasons-help`} className="min-w-0">
    <legend className="text-sm font-medium text-text-primary">What does this rest on?</legend>
    <p id={`${prefix}-reasons-help`} className="mt-1 text-xs leading-5 text-text-muted">Optional. What has to stay true for this to be the right choice, one reason at a time.</p>
    {value.length ? <ol className="mt-2 space-y-3">
      {value.map((reason, index) => {
        const id = reasonId(prefix, reason.key);
        const watch = premises.watchFor(id);
        return <li key={reason.key} className="min-w-0">
          <div className="flex min-w-0 items-start gap-1.5">
            <label htmlFor={id} className="sr-only">Reason {index + 1}</label>
            <textarea id={id} rows={1} value={reason.text} maxLength={REASON_TEXT_MAX} placeholder="We rely on…"
              onChange={(event) => update(reason.key, { text: event.target.value.replace(/\r?\n/g, " ") })}
              onKeyDown={(event) => onKeyDown(event, index)}
              className="min-h-11 w-full min-w-0 resize-none rounded-lg border border-control-border bg-surface px-3.5 py-2.5 text-sm leading-6 text-text-primary [field-sizing:content] placeholder:text-text-muted disabled:opacity-60" />
            <button type="button" id={`${id}-remove`} onClick={() => remove(index)} aria-label={`Remove reason ${index + 1}`} className="grid size-11 shrink-0 place-items-center rounded-lg text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-60"><Trash2 size={16} aria-hidden="true" /></button>
          </div>
          <FieldNotices premises={premises} fieldId={id} />
          {watch ? <WatchLine watch={watch} onLink={(premise) => link(reason.key, premise)} /> : null}
          {reason.premise === null && reason.text.trim() ? <LinkPremise of={`reason ${index + 1}`} taken={taken} disabled={disabled} onPick={({ number }) => link(reason.key, number)} /> : null}
        </li>;
      })}
    </ol> : null}
    <button type="button" id={addId} disabled={full} onClick={add} className="mt-2 inline-flex min-h-10 items-center gap-2 rounded-lg border border-dashed border-control-border px-3.5 text-sm font-medium text-brand-link hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-60 max-sm:min-h-11">
      <Plus size={15} aria-hidden="true" />{full ? `${REASONS_MAX} reasons at most` : value.length ? "Add another reason" : "Add a reason"}
    </button>
    {full ? null : <div className="mt-1"><LinkPremise label="Add a reason from a public premise" taken={taken} disabled={disabled} onPick={addLinked} /></div>}
  </fieldset>;
}
