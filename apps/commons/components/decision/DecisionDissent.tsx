"use client";

import { MessageSquareWarning } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";

import { GuestLabel } from "@/components/common/GuestLabel";
import { Markdown } from "@/components/common/Markdown";
import { Modal } from "@/components/common/Modal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { DecisionDate } from "@/components/decision/decisionUI";
import { buttonClasses } from "@/components/ui/Button";
import { useDissent, useDissentActions, useDissentHistory } from "@/hooks/useDissent";
import { DISSENT_BODY_MAX, DISSENT_BODY_MIN } from "@repo/validators/dissent";

// Dissent notes on a finalized or superseded decision (signature depth FRD,
// F4, FR-11, FR-12): one per member, editable with its earlier versions kept,
// or withdrawn. Proposals show nothing here; disagreement before finalizing
// goes through a review ("Disagree and commit").

type Status = "PROPOSED" | "DECIDED" | "SUPERSEDED";
type MutationError = { data?: { code?: string } | null; message?: string } | null | undefined;

const button = "inline-flex min-h-9 items-center justify-center gap-2 rounded-[9px] px-3 text-[0.8125rem] font-medium transition-colors duration-150 ease-out focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-55";
const primary = `${button} bg-brand-action px-3.5 text-on-brand-action hover:bg-brand-action-hover`;
const quiet = `${button} border border-border bg-surface text-text-primary hover:bg-surface-hover`;
const ghost = `${button} text-text-secondary hover:bg-surface-hover`;
const field = "w-full min-w-0 rounded-[10px] border border-control-border bg-surface px-3 py-2 text-sm text-text-primary focus-visible:border-focus-ring focus-visible:!outline-none focus-visible:ring-2 focus-visible:ring-focus-ring/25";

// The message for a note that is too short, or null when it can be saved.
export function dissentBodyProblem(body: string) {
  const length = body.trim().length;
  if (!length) return "Say why you disagree.";
  if (length < DISSENT_BODY_MIN) return `Say why in at least ${DISSENT_BODY_MIN} characters.`;
  if (length > DISSENT_BODY_MAX) return `Keep it to ${DISSENT_BODY_MAX.toLocaleString("en")} characters.`;
  return null;
}

export function dissentError(error: MutationError, fallback: string) {
  if (!error) return null;
  const code = error.data?.code;
  // The server's own words for the FRD's errors (a proposal, a second note).
  if (code === "CONFLICT" && error.message) return error.message;
  if (code === "FORBIDDEN" || code === "UNAUTHORIZED") return "You no longer have permission for this action. Your draft is still here.";
  if (code === "NOT_FOUND") return "This dissent note or decision is no longer available.";
  if (code === "TOO_MANY_REQUESTS") return "Too many attempts. Please wait a moment and try again.";
  return error.message || fallback;
}

function NoteForm({ id, label, initial, submitLabel, pendingLabel, pending, error, onSubmit, onCancel }: {
  id: string; label: string; initial: string; submitLabel: string; pendingLabel: string; pending: boolean;
  error: string | null; onSubmit: (body: string) => void; onCancel: () => void;
}) {
  const [body, setBody] = useState(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    const found = dissentBodyProblem(body);
    if (found) { setProblem(found); ref.current?.focus(); return; }
    onSubmit(body.trim());
  };
  const described = [`${id}-help`, problem ? `${id}-error` : ""].filter(Boolean).join(" ");
  return <form onSubmit={submit} className="mt-3 space-y-2 rounded-xl border border-border-subtle bg-surface px-3.5 py-3">
    <label htmlFor={id} className="block text-sm font-medium text-text-primary">{label}</label>
    <textarea id={id} ref={ref} autoFocus rows={3} maxLength={DISSENT_BODY_MAX} value={body} onChange={(event) => { setBody(event.target.value); setProblem(null); }} aria-invalid={Boolean(problem)} aria-describedby={described} className={field} />
    <p id={`${id}-help`} className="text-xs text-text-muted">{DISSENT_BODY_MIN} to {DISSENT_BODY_MAX.toLocaleString("en")} characters. Everyone in the workspace can read it.</p>
    {problem ? <p id={`${id}-error`} role="alert" className="text-xs text-danger">{problem}</p> : null}
    {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
    <div className="flex flex-wrap gap-2">
      <button type="submit" disabled={pending} className={primary}>{pending ? pendingLabel : submitLabel}</button>
      <button type="button" onClick={onCancel} disabled={pending} className={ghost}>Cancel</button>
    </div>
  </form>;
}

// A note's earlier versions, loaded when opened (FR-12).
function EarlierVersions({ workspaceId, decisionId, dissentId, count }: { workspaceId: string; decisionId: string; dissentId: string; count: number }) {
  const [open, setOpen] = useState(false);
  const history = useDissentHistory(workspaceId, decisionId, dissentId, open);
  return <details className="mt-1.5 text-sm" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="inline-flex min-h-9 cursor-pointer items-center rounded-sm px-1 text-xs font-medium text-brand-link hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring">Edited · earlier {count === 1 ? "version" : `versions (${count})`}</summary>
    {history.isLoading ? <div className="py-2"><LoadingState label="Loading earlier versions..." /></div> : null}
    {history.error ? <p role="alert" className="mt-1 text-xs text-danger">Could not load earlier versions.</p> : null}
    {history.data ? <ol aria-label="Earlier versions" className="mt-2 space-y-2 border-l border-border-subtle pl-4">
      {history.data.earlier.map((version) => <li key={version.id} className="text-text-secondary">
        <div className="wrap-anywhere"><Markdown text={version.body} /></div>
        <p className="mt-0.5 text-xs text-text-muted">Replaced <DecisionDate value={version.createdAt} /></p>
      </li>)}
    </ol> : null}
  </details>;
}

export function DecisionDissent({ workspaceId, decisionId, record }: { workspaceId: string; decisionId: string; record: { status: Status } }) {
  const finalized = record.status !== "PROPOSED";
  const dissent = useDissent(workspaceId, decisionId, finalized);
  const actions = useDissentActions(workspaceId, decisionId);
  const [recording, setRecording] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [withdrawing, setWithdrawing] = useState<string | null>(null);
  const recordButton = useRef<HTMLButtonElement>(null);
  if (!finalized) return null;
  const data = dissent.data;

  return <section aria-labelledby="dissent-heading" className="mt-8 border-t border-border-subtle pt-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="dissent-heading" className="type-canopy-label m-0">{data?.notes.length ? `Dissent · ${data.notes.length}` : "Dissent"}</h2>
      {data?.viewer.canRecord && !recording ? <button ref={recordButton} type="button" onClick={() => { actions.record.reset(); setRecording(true); }} className={quiet}><MessageSquareWarning size={15} aria-hidden="true" /> Record dissent</button> : null}
    </div>
    {dissent.isLoading ? <div className="py-5"><LoadingState label="Loading dissent..." /></div> : null}
    {dissent.error && !data ? <div className="py-5"><ErrorState title="Could not load dissent" onRetry={() => void dissent.refetch()} retrying={dissent.isFetching} /></div> : null}
    {data ? <>
      {!data.notes.length && !recording ? <p className="mt-2 max-w-[62ch] text-sm leading-6 text-text-secondary">Nobody has recorded dissent. If you disagree with this decision, say why so it stays on the record.</p> : null}
      {recording ? <NoteForm
        id="dissent-new" label="Why do you disagree?" initial="" submitLabel="Record dissent" pendingLabel="Saving..."
        pending={actions.record.isPending} error={dissentError(actions.record.error, "Could not record your dissent. Please try again.")}
        onSubmit={(body) => actions.record.mutate({ workspaceId, decisionId, body }, { onSuccess: () => setRecording(false) })}
        onCancel={() => { setRecording(false); requestAnimationFrame(() => recordButton.current?.focus()); }}
      /> : null}
      {data.notes.length ? <ul aria-label="Dissent notes" className="mt-4 space-y-2.5">
        {data.notes.map((note) => <li key={note.id} className="rounded-xl border border-attention/35 bg-surface px-3.5 py-3">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-medium text-text-primary">{note.authorLabel}</span>
            {/* H7 slots (author): enterprise rows fill their own component's body. */}
            <GuestLabel workspaceId={workspaceId} member={{ id: note.authorId }} />
            {/* /H7 slots */}
            {note.mine ? <span className="text-xs text-text-muted">(you)</span> : null}
            <span className="text-xs text-text-muted"><DecisionDate value={note.createdAt} /></span>
            {note.mine && editing !== note.id ? <span className="ml-auto flex gap-1">
              <button type="button" onClick={() => { actions.edit.reset(); setEditing(note.id); }} aria-label="Edit your dissent" className={ghost}>Edit</button>
              <button type="button" onClick={() => { actions.withdraw.reset(); setWithdrawing(note.id); }} aria-label="Withdraw your dissent" className={ghost}>Withdraw</button>
            </span> : null}
          </div>
          {editing === note.id ? <NoteForm
            id={`dissent-edit-${note.id}`} label="Edit your dissent" initial={note.body} submitLabel="Save" pendingLabel="Saving..."
            pending={actions.edit.isPending} error={dissentError(actions.edit.error, "Could not save your dissent. Please try again.")}
            onSubmit={(body) => actions.edit.mutate({ workspaceId, decisionId, dissentId: note.id, body }, { onSuccess: () => setEditing(null) })}
            onCancel={() => setEditing(null)}
          /> : <div className="mt-1.5 wrap-anywhere text-sm leading-6 text-text-secondary"><Markdown text={note.body} /></div>}
          {note.edited ? <EarlierVersions workspaceId={workspaceId} decisionId={decisionId} dissentId={note.id} count={note.editCount} /> : null}
        </li>)}
      </ul> : null}
    </> : null}
    {withdrawing ? <Modal title="Withdraw your dissent?" description="It will no longer show on this decision. The withdrawal stays in the activity feed, and you can record dissent again later." onClose={() => setWithdrawing(null)} busy={actions.withdraw.isPending}>
      {actions.withdraw.error ? <p role="alert" className="text-sm text-danger">{dissentError(actions.withdraw.error, "Could not withdraw your dissent. Please try again.")}</p> : null}
      <div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" onClick={() => setWithdrawing(null)} disabled={actions.withdraw.isPending} className={ghost}>Keep it</button>
        <button type="button" onClick={() => actions.withdraw.mutate({ workspaceId, decisionId, dissentId: withdrawing }, { onSuccess: () => setWithdrawing(null) })} disabled={actions.withdraw.isPending} className={buttonClasses({ variant: "danger" })}>{actions.withdraw.isPending ? "Withdrawing..." : "Withdraw dissent"}</button>
      </div>
    </Modal> : null}
  </section>;
}
