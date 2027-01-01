"use client";

import { useId, useState } from "react";

import type { AiTerms } from "@repo/validators/intelligence";
import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { acknowledgement, disclosureSections } from "@/lib/ai/disclosure";

// Turning AI on, or accepting new terms (H6 FRD, F1.2, F1.4, FR-2, FR-3):
// what AI does, what is sent, to whom and under which terms, then the
// acknowledgement. Nothing changes until the manager checks it and confirms.
export function EnableAiDialog({ workspaceName, terms, renewing = false, busy, error, onConfirm, onClose }: {
  workspaceName: string;
  terms: AiTerms;
  // A workspace that had AI on under older terms.
  renewing?: boolean;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const checkId = useId();
  const [accepted, setAccepted] = useState(false);
  return <Modal
    title={renewing ? "Accept the new AI terms" : `Turn on AI in ${workspaceName}?`}
    description={renewing
      ? "This server's AI terms changed. AI stays paused in this workspace until a manager accepts them."
      : "Read how AI works in Commons before you turn it on. You can turn it off at any time."}
    onClose={onClose}
    busy={busy}
  >
    <dl className="m-0 mt-5 space-y-3.5">
      {disclosureSections(terms).map((section) => <div key={section.title} className="border-l-2 border-callout-line pl-3">
        <dt className="text-sm font-medium text-text-primary">{section.title}</dt>
        <dd className="m-0 mt-0.5 text-[0.8125rem] leading-6 text-text-secondary">{section.text}</dd>
      </div>)}
    </dl>
    <label htmlFor={checkId} className="mt-5 flex min-h-11 cursor-pointer items-start gap-3 rounded-[10px] border border-border-subtle px-3 py-2.5 hover:bg-surface-hover">
      <input id={checkId} type="checkbox" checked={accepted} disabled={busy} onChange={(event) => setAccepted(event.target.checked)} className="mt-0.5 size-4 accent-[var(--color-brand-action)]" />
      <span className="text-sm font-medium text-text-primary">{acknowledgement(workspaceName)}</span>
    </label>
    {error ? <p role="alert" className="m-0 mt-3 text-sm text-danger">{error}</p> : null}
    <div className="mt-5 flex flex-wrap justify-end gap-2">
      <Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={busy || !accepted} onClick={onConfirm}>{busy ? "Turning on…" : renewing ? "Accept and turn on AI" : "Turn on AI"}</Button>
    </div>
  </Modal>;
}
