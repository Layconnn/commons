"use client";

import { useId, useState } from "react";
import type { PremiseDraft } from "@repo/validators/premise";

import { ActionModal } from "@/components/common/ActionModal";
import { premiseNumber } from "@/lib/premises/name";
import { trpc } from "@/lib/trpc/api-client";
import { useFocusNext } from "../writing/focus";
import { fieldClasses, problemText, useRefreshCurator } from "./shared";

// Sending a draft back with what should change. It waits for a new text.
export function SendBackDialog({ draft, onClose, onDone }: { draft: PremiseDraft; onClose: () => void; onDone: (message: string) => void }) {
  const id = useId();
  const code = premiseNumber(draft.number);
  const [note, setNote] = useState("");
  const [empty, setEmpty] = useState(false);
  const focusNext = useFocusNext();
  const refresh = useRefreshCurator();
  const sendBack = trpc.premiseCurator.sendBack.useMutation({ onSuccess: async () => { onDone(`${code} is sent back. It waits here until its text changes.`); await refresh(); } });
  return <ActionModal title={`Send back ${code}`} description={draft.statement} confirmLabel="Send back" busyLabel="Sending…" busy={sendBack.isPending}
    error={empty ? null : problemText(sendBack.error, `Could not send ${code} back. Try again.`)} onClose={onClose}
    onConfirm={() => { if (note.trim()) sendBack.mutate({ number: draft.number, note: note.trim() }); else { setEmpty(true); focusNext(id); } }}>
    <label htmlFor={id} className="text-sm font-semibold text-text-primary">What should change?</label>
    <textarea id={id} rows={3} maxLength={1000} value={note} aria-required="true" aria-invalid={empty || undefined} aria-describedby={empty ? `${id}-problem` : undefined} onChange={(event) => { setEmpty(false); setNote(event.target.value); }} className={fieldClasses} />
    {empty ? <p id={`${id}-problem`} role="alert" className="mt-1 text-sm text-danger">Say what should change.</p> : null}
  </ActionModal>;
}
