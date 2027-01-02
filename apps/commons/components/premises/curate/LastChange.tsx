"use client";

import { useId, useState, type FormEvent } from "react";
import { CORRECTION_MIN, UNDO_REASON, type PremiseChangeResult } from "@repo/validators/premise";

import { ActionModal } from "@/components/common/ActionModal";
import { Modal } from "@/components/common/Modal";
import { DialogLayer } from "@/components/scheduling/DialogLayer";
import { Button } from "@/components/ui/Button";
import { CHECKS_LIVE } from "@/lib/premises/release";
import { premiseNumber } from "@/lib/premises/name";
import { trpc } from "@/lib/trpc/api-client";
import { clock, fieldClasses, problemText, useIsAhead, useRefreshCurator } from "./shared";

type Props = { change: PremiseChangeResult; onClose: () => void; onDone: (message: string) => void };

/** An answer can be undone for 10 minutes, and corrected with a reason after that (FR-23, FR-25). */
export const undoUntil = (change: PremiseChangeResult | null) => change?.undoable ? change.fanOutAt : null;
export const untilWords = (change: PremiseChangeResult) => CHECKS_LIVE ? `Decisions reopen at ${clock(change.fanOutAt)}.` : `You can undo until ${clock(change.fanOutAt)}.`;

// On a finding's own page: Undo for 10 minutes, then Correct, by itself.
export function LastChange({ change, onDone }: Pick<Props, "change" | "onDone">) {
  const undoable = useIsAhead([undoUntil(change)])(undoUntil(change));
  const [open, setOpen] = useState(false);
  const Dialog = undoable ? UndoDialog : CorrectDialog;
  return <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-sm">
    {undoable ? <span className="text-text-secondary">{untilWords(change)}</span> : null}
    <Button size="sm" onClick={() => setOpen(true)}>{undoable ? "Undo" : "Correct the last change"}<span className="sr-only">{undoable ? " the change" : ""} to {premiseNumber(change.number)}</span></Button>
    {open ? <Dialog change={change} onClose={() => setOpen(false)} onDone={(message) => { setOpen(false); onDone(message); }} /> : null}
  </div>;
}

export function UndoDialog({ change, onClose, onDone }: Props) {
  const refresh = useRefreshCurator();
  const code = premiseNumber(change.number);
  const undo = trpc.premiseCurator.correct.useMutation({
    onSuccess: async () => { onDone(`The change to ${code} is undone.`); await refresh(); },
    onError: () => { void refresh(); },
  });
  return <ActionModal title={`Undo the change to ${code}?`} description={`The answer goes back to what it was. ${untilWords(change)}`} confirmLabel="Undo the change" busyLabel="Undoing…" busy={undo.isPending}
    error={problemText(undo.error, "Could not undo it. Try again.")} onClose={onClose} onConfirm={() => undo.mutate({ changeId: change.changeId, reason: UNDO_REASON })} />;
}

export function CorrectDialog({ change, onClose, onDone }: Props) {
  const id = useId();
  const [reason, setReason] = useState("");
  const [short, setShort] = useState(false);
  const refresh = useRefreshCurator();
  const code = premiseNumber(change.number);
  const correct = trpc.premiseCurator.correct.useMutation({ onSuccess: async () => { onDone(`The change to ${code} is corrected.`); await refresh(); } });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (correct.isPending) return;
    if (reason.trim().length < CORRECTION_MIN) { setShort(true); return; }
    correct.mutate({ changeId: change.changeId, reason: reason.trim() });
  };
  return <DialogLayer><Modal title={`Correct the change to ${code}`} description="The answer goes back to what it was. The change stays in the public history, crossed out, with your reason." onClose={onClose} busy={correct.isPending}>
    <form onSubmit={submit} noValidate aria-label="Correct the change">
      <label htmlFor={id} className="text-sm font-semibold text-text-primary">What was wrong?</label>
      <textarea id={id} rows={3} maxLength={1000} value={reason} aria-required="true" aria-invalid={short || undefined} aria-describedby={`${id}-hint${short ? ` ${id}-problem` : ""}`} onChange={(event) => { setShort(false); setReason(event.target.value); }} className={fieldClasses} />
      <p id={`${id}-hint`} className="mt-1 text-xs text-text-muted">Everyone can read this. At least {CORRECTION_MIN} characters.</p>
      {short ? <p id={`${id}-problem`} role="alert" className="mt-1 text-sm text-danger">Say what was wrong in at least {CORRECTION_MIN} characters.</p> : null}
      {correct.error ? <p role="alert" className="mt-3 text-sm text-danger">{problemText(correct.error, "Could not correct it. Try again.")}</p> : null}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={onClose} disabled={correct.isPending}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={correct.isPending}>{correct.isPending ? "Correcting..." : "Correct it"}</Button>
      </div>
    </form>
  </Modal></DialogLayer>;
}
