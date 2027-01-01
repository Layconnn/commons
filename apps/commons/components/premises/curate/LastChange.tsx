"use client";

import { useId, useState, type FormEvent } from "react";
import { CORRECTION_MIN, UNDO_REASON, type PremiseChangeResult } from "@repo/validators/premise";

import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { CHECKS_LIVE } from "@/lib/premises/release";
import { premiseNumber } from "@/lib/premises/name";
import { trpc } from "@/lib/trpc/api-client";
import { clock, fieldClasses, problemText, usePassed, useRefreshCurator } from "./shared";

// The latest change of an answer: Undo for 10 minutes, then Correct with a
// reason (FR-23, FR-25). Undo turns into Correct by itself.
export function LastChange({ change, onDone }: { change: PremiseChangeResult; onDone: (message: string) => void }) {
  const passed = usePassed(change.fanOutAt);
  const [correcting, setCorrecting] = useState(false);
  const refresh = useRefreshCurator();
  const code = premiseNumber(change.number);
  const undo = trpc.premiseCurator.correct.useMutation({
    onSuccess: async () => { onDone(`The change to ${code} is undone.`); await refresh(); },
    onError: () => { void refresh(); },
  });
  const undoable = change.undoable && !passed;

  return <div className="min-w-0 text-sm">
    {undoable ? <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="text-text-secondary">{CHECKS_LIVE ? `Decisions reopen at ${clock(change.fanOutAt)}.` : `You can undo until ${clock(change.fanOutAt)}.`}</span>
      <Button size="sm" disabled={undo.isPending} onClick={() => undo.mutate({ changeId: change.changeId, reason: UNDO_REASON })}>{undo.isPending ? "Undoing..." : "Undo"}<span className="sr-only"> the change to {code}</span></Button>
    </div> : <Button size="sm" onClick={() => setCorrecting(true)}>Correct the last change<span className="sr-only"> to {code}</span></Button>}
    {undo.error ? <p role="alert" className="mt-2 text-danger">{problemText(undo.error, "Could not undo it. Try again.")}</p> : null}
    {correcting ? <CorrectDialog change={change} onClose={() => setCorrecting(false)} onDone={(message) => { setCorrecting(false); onDone(message); }} /> : null}
  </div>;
}

function CorrectDialog({ change, onClose, onDone }: { change: PremiseChangeResult; onClose: () => void; onDone: (message: string) => void }) {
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
  return <Modal title={`Correct the change to ${code}`} description="The answer goes back to what it was. The change stays in the public history, crossed out, with your reason." onClose={onClose} busy={correct.isPending}>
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
  </Modal>;
}
