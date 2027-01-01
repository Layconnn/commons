"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import type { RevisitChoice } from "@repo/validators/follow-through";
import type { ReasonPremise } from "@repo/validators/premise";
import { ReasonPremiseLine } from "@/components/premises/record/ReasonPremiseLine";
import { decisionError } from "./decisionUI";
import { Button } from "@/components/ui/Button";
import { dialogPanelClasses, dialogTitleClasses, overlayLabelClasses, scrimClasses } from "@/components/ui/overlay";
import { useFollowThroughActions } from "@/hooks/useFollowThrough";
import { addDays, addMonths, formatDay, isDue, localToday, QUICK_MONTHS } from "@/lib/follow-through-dates";

// The decision as the follow-through dialogs need it (decision.getById).
export type FollowThroughDecision = {
  id: string;
  question: string;
  version: number;
  status: "PROPOSED" | "DECIDED" | "SUPERSEDED";
  // The owning team (H7): its grant may allow replacing this decision.
  teamId?: string | null;
  ownerId: string | null;
  owner: { id: string; label: string } | null;
  revisitAt: Date | string | null;
  outcomeReviewAt: Date | string | null;
  assumptions: Array<{ id: string; text: string; state: "HOLDING" | "FAILED"; note: string | null; acknowledgedAt?: Date | string | null; premise?: ReasonPremise | null }>;
};

const fieldClasses = "w-full rounded-[10px] border border-control-border bg-surface px-3 py-2 text-sm text-text-primary !outline-none focus-visible:border-focus-ring focus-visible:ring-2 focus-visible:ring-focus-ring/25";
const radioCardClasses = "flex min-w-0 cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 text-sm focus-within:outline-2 focus-within:outline-focus-ring";

// A modal dialog with a focus trap, shared by the revisit and outcome forms.
export function FollowThroughDialog({ titleId, label, title, description, busy, onClose, children, footer }: {
  titleId: string;
  label: string;
  title: string;
  description: ReactNode;
  busy: boolean;
  onClose: () => void;
  children: ReactNode;
  footer: ReactNode;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => { dialogRef.current?.focus(); }, []);
  return <div className={`${scrimClasses} z-50 flex items-end justify-center sm:items-center sm:p-4`} onKeyDown={(event) => {
    if (event.key === "Escape" && !busy) onClose();
    if (event.key !== "Tab" || !dialogRef.current) return;
    const controls = Array.from(dialogRef.current.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), textarea:not(:disabled)"));
    const first = controls[0]; const last = controls[controls.length - 1];
    if (first && last && (event.shiftKey ? document.activeElement === first || document.activeElement === dialogRef.current : document.activeElement === last || document.activeElement === dialogRef.current)) {
      event.preventDefault(); (event.shiftKey ? last : first).focus();
    }
  }}>
    <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={`${titleId}-description`} className={`${dialogPanelClasses} max-h-[92vh] w-full max-w-2xl overflow-y-auto p-4 sm:p-6`}>
      <p className={overlayLabelClasses}>{label}</p>
      <h2 id={titleId} className={`${dialogTitleClasses} mt-1.5`}>{title}</h2>
      <div id={`${titleId}-description`} className="mt-2 wrap-anywhere text-sm leading-6 text-text-secondary">{description}</div>
      {children}
      <div className="mt-6 flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">{footer}</div>
    </div>
  </div>;
}

// A day from tomorrow on, with the quick picks (FRD, F7).
export function NextDayPicker({ id, label, value, onChange, disabled }: { id: string; label: string; value: string; onChange: (value: string) => void; disabled?: boolean }) {
  const today = localToday();
  return <div className="mt-3 rounded-xl border border-border-subtle bg-surface-subtle px-3.5 py-3">
    <label htmlFor={id} className="block text-sm font-medium text-text-primary">{label}</label>
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <input id={id} type="date" required min={addDays(today, 1)} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} className={`${fieldClasses} !w-auto`} />
      <div role="group" aria-label="Quick picks" className="flex flex-wrap gap-1.5">
        {QUICK_MONTHS.map((months) => {
          const day = addMonths(today, months);
          return <Button key={months} size="sm" variant={value === day ? "primary" : "secondary"} aria-pressed={value === day} disabled={disabled} onClick={() => onChange(day)}>{months === 12 ? "1 year" : `${months} ${months === 1 ? "month" : "months"}`}</Button>;
        })}
      </div>
    </div>
  </div>;
}

type Mark = { state: "HOLDING" | "FAILED"; note: string };

// F8: mark each assumption Holds or Failed, then keep with a next date, keep
// with no further revisit, or supersede (finalized decisions).
export function RevisitDialog({ workspaceId, decision, canSupersede, onClose, onSupersede }: {
  workspaceId: string;
  decision: FollowThroughDecision;
  // A manager can replace a finalized decision straight after.
  canSupersede: boolean;
  onClose: () => void;
  onSupersede: () => void;
}) {
  const { recordRevisit } = useFollowThroughActions(workspaceId, decision.id);
  const [marks, setMarks] = useState<Record<string, Mark>>(() => Object.fromEntries(decision.assumptions.map((item) => [item.id, { state: item.state, note: item.note ?? "" }])));
  const [choice, setChoice] = useState<RevisitChoice>("KEEP_NEXT");
  const [nextAt, setNextAt] = useState(() => addMonths(localToday(), 3));
  const [tooSoon, setTooSoon] = useState(false);
  const submitting = useRef(false);
  const finalized = decision.status === "DECIDED";
  const pending = recordRevisit.isPending;
  const due = decision.revisitAt ? (isDue(decision.revisitAt) ? `Due since ${formatDay(decision.revisitAt)}.` : `Planned for ${formatDay(decision.revisitAt)}.`) : "No revisit date was set.";

  const submit = async () => {
    if (submitting.current) return;
    if (choice === "KEEP_NEXT" && (!nextAt || nextAt <= localToday())) { setTooSoon(true); return; }
    submitting.current = true;
    try {
      await recordRevisit.mutateAsync({
        workspaceId, decisionId: decision.id, expectedVersion: decision.version, choice,
        assumptions: decision.assumptions.map((item) => ({ id: item.id, state: item.premise ? item.state : marks[item.id]?.state ?? item.state, note: marks[item.id]?.note.trim() || null })),
        ...(choice === "KEEP_NEXT" ? { nextAt } : {}),
      });
      onClose();
      if (choice === "SUPERSEDE" && canSupersede) onSupersede();
    } catch { /* The marks stay for another try. */ }
    finally { submitting.current = false; }
  };

  const choices: Array<{ value: RevisitChoice; label: string; hint: string }> = [
    { value: "KEEP_NEXT", label: "Keep, next revisit on a date", hint: "The decision stands; check it again later." },
    { value: "KEEP_DONE", label: "Keep, no further revisit", hint: "The decision stands and needs no more check-ins." },
    ...(finalized ? [{ value: "SUPERSEDE" as const, label: "Supersede", hint: canSupersede ? "Record this revisit, then choose the decision that replaces it." : "Record this revisit. A workspace manager replaces the decision." }] : []),
  ];

  return <FollowThroughDialog
    titleId="revisit-title" label="Revisit" title="Revisit this decision" busy={pending} onClose={onClose}
    description={<><strong className="text-text-primary">{decision.question}</strong> · {due}</>}
    footer={<>
      <Button variant="ghost" disabled={pending} onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={pending} onClick={() => void submit()}>{pending ? "Recording..." : "Record revisit"}</Button>
    </>}
  >
    <fieldset disabled={pending} className="mt-5">
      <legend className="text-sm font-medium text-text-primary">Assumptions</legend>
      {decision.assumptions.length ? <ul className="mt-2 flex flex-col gap-2.5">{decision.assumptions.map((item, index) => {
        const mark = marks[item.id] ?? { state: item.state, note: "" };
        const set = (next: Partial<Mark>) => setMarks((current) => ({ ...current, [item.id]: { ...mark, ...next } }));
        // A linked reason follows its premise, so there is nothing to mark.
        if (item.premise) return <li key={item.id} className="rounded-xl border border-border-subtle bg-surface px-3.5 py-3">
          <p className="wrap-anywhere text-sm text-text-primary"><span className="sr-only">Assumption {index + 1}: </span>{item.text}</p>
          <ReasonPremiseLine premise={item.premise} />
          {item.note ? <p className="mt-1 wrap-anywhere text-xs text-text-secondary">{item.note}</p> : null}
        </li>;
        return <li key={item.id} className="rounded-xl border border-border-subtle bg-surface px-3.5 py-3">
          <fieldset>
            <legend className="wrap-anywhere text-sm text-text-primary"><span className="sr-only">Assumption {index + 1}: </span>{item.text}</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {(["HOLDING", "FAILED"] as const).map((state) => <label key={state} className={`inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-[9px] border px-3 text-[0.8125rem] focus-within:outline-2 focus-within:outline-focus-ring ${mark.state === state ? state === "FAILED" ? "border-danger bg-attention-soft text-attention-text" : "border-brand-link bg-callout text-text-primary" : "border-border text-text-secondary hover:bg-surface-hover"}`}>
                <input type="radio" name={`assumption-${item.id}`} value={state} checked={mark.state === state} onChange={() => set({ state })} className="accent-brand-accent" />
                {state === "HOLDING" ? "Holds" : "Failed"}
              </label>)}
            </div>
            <label htmlFor={`assumption-note-${item.id}`} className="mt-2.5 block text-xs font-medium text-text-secondary">Note (optional)</label>
            <input id={`assumption-note-${item.id}`} type="text" maxLength={500} value={mark.note} onChange={(event) => set({ note: event.target.value })} className={`${fieldClasses} mt-1`} />
          </fieldset>
        </li>;
      })}</ul> : <p className="mt-2 text-sm text-text-secondary">This decision lists no assumptions. Its stewards can add them under Details.</p>}
    </fieldset>
    <fieldset disabled={pending} className="mt-5">
      <legend className="text-sm font-medium text-text-primary">What happens next</legend>
      <div className="mt-2 flex flex-col gap-2">{choices.map((item) => <label key={item.value} className={`${radioCardClasses} ${choice === item.value ? "border-brand-link bg-callout" : "border-border-subtle hover:bg-surface-hover"}`}>
        <input type="radio" name="revisit-choice" value={item.value} checked={choice === item.value} onChange={() => { setChoice(item.value); setTooSoon(false); }} className="mt-1 accent-brand-accent" />
        <span className="min-w-0"><span className="block font-medium text-text-primary">{item.label}</span><span className="mt-0.5 block text-xs text-text-muted">{item.hint}</span></span>
      </label>)}</div>
      {choice === "KEEP_NEXT" ? <NextDayPicker id="revisit-next" label="Next revisit on" value={nextAt} onChange={(value) => { setNextAt(value); setTooSoon(false); }} disabled={pending} /> : null}
    </fieldset>
    {tooSoon ? <p role="alert" className="mt-3 text-sm text-danger">Choose a date from tomorrow on.</p> : null}
    {recordRevisit.error ? <p role="alert" className="mt-4 text-sm text-danger">{recordRevisit.error.data?.code === "BAD_REQUEST" ? recordRevisit.error.message : decisionError(recordRevisit.error, "Could not record the revisit. Your marks are still here.")}</p> : null}
  </FollowThroughDialog>;
}
