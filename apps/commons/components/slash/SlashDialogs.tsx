"use client";

import { BellRing, GitPullRequestArrow, LoaderCircle } from "lucide-react";
import { useId, useState } from "react";

import { REMINDER_NOTE_MAX } from "@repo/validators/scheduling";
import { Modal } from "@/components/common/Modal";
import { DialogLayer } from "@/components/scheduling/DialogLayer";
import { resolveChoice, TimePicker, useTimeChoice } from "@/components/scheduling/TimePicker";
import { REMINDER_BOUNDS, reminderPresets, SEND_LATER_BOUNDS, sendLaterPresets } from "@/components/scheduling/times";
import { Button } from "@/components/ui/Button";

// The dialogs a slash command opens when it needs more (F13, step 2):
// /decide without a question (FR-49), and /remind with a time it could not
// read (FR-51). Both keep what the member typed.

const fieldClasses = "w-full min-w-0 rounded-[10px] border border-control-border bg-surface px-3 py-2 text-sm leading-6 text-text-primary placeholder:text-text-muted !outline-none focus-visible:border-focus-ring focus-visible:ring-2 focus-visible:ring-focus-ring/25 disabled:opacity-60";

export function DecideDialog({ where, busy, error, onClose, onPropose }: {
  // "#design", "this conversation" or "this discussion".
  where: string;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onPropose: (question: string) => void;
}) {
  const fieldId = useId();
  const [question, setQuestion] = useState("");
  const [attempted, setAttempted] = useState(false);
  const problem = !question.trim() ? "Write the question." : question.trim().length > 240 ? "Keep the question under 240 characters." : null;
  const submit = () => {
    setAttempted(true);
    if (!problem) onPropose(question.trim());
  };
  return <DialogLayer><Modal title="Propose a decision" description={`A General proposal from ${where}, owned by you. Add the details on the decision page.`} onClose={onClose} busy={busy}>
    <form onSubmit={(event) => { event.preventDefault(); submit(); }} noValidate>
      <label htmlFor={fieldId} className="mb-2 block text-sm font-medium text-text-primary">Question</label>
      <input id={fieldId} value={question} onChange={(event) => setQuestion(event.target.value)} maxLength={240} disabled={busy} placeholder="Ship the beta on Friday?"
        aria-invalid={attempted && Boolean(problem)} aria-describedby={attempted && problem ? `${fieldId}-problem` : undefined} className={fieldClasses} />
      {attempted && problem ? <p id={`${fieldId}-problem`} className="m-0 mt-1.5 text-sm text-danger">{problem}</p> : null}
      {error ? <p role="alert" className="mt-3 rounded-[10px] border-l-2 border-danger bg-surface-subtle px-3 py-2 text-sm text-danger">{error}</p> : null}
      <div className="mt-6 flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy} icon={busy ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : <GitPullRequestArrow size={16} aria-hidden="true" />}>
          {busy ? "Proposing..." : "Propose"}
        </Button>
      </div>
    </form>
  </Modal></DialogLayer>;
}

export type RemindPickerTarget = { kind: "me" } | { kind: "channel"; label: string };

// "We couldn't read "next-ish Friday". Pick a time." (FRD, States and copy.)
export function RemindPickerDialog({ target, unclear, text, timeZone, busy, error, onClose, onPick }: {
  target: RemindPickerTarget;
  unclear: string;
  // What to remind about (or post), editable.
  text: string;
  timeZone: string;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onPick: (at: Date, text: string) => void;
}) {
  const fieldId = useId();
  const toChannel = target.kind === "channel";
  const { now, presets, choice, setChoice } = useTimeChoice(toChannel ? sendLaterPresets : reminderPresets, timeZone);
  const bounds = toChannel ? SEND_LATER_BOUNDS : REMINDER_BOUNDS;
  const [value, setValue] = useState(text);
  const [attempted, setAttempted] = useState(false);
  const limit = toChannel ? 4000 : REMINDER_NOTE_MAX;
  const textProblem = !value.trim() ? (toChannel ? "Write the message." : "Write what to remind you about.") : value.trim().length > limit ? `Keep it under ${limit.toLocaleString("en-US")} characters.` : null;
  const submit = () => {
    setAttempted(true);
    const { at, problem } = resolveChoice(choice, presets, timeZone, bounds);
    if (!at || problem || textProblem) return;
    onPick(at, value.trim());
  };
  return <DialogLayer><Modal
    title={toChannel ? `Remind ${target.label}` : "Set a reminder"}
    description={<span role="status">{`We couldn't read "${unclear}". Pick a time.`}</span>}
    onClose={onClose}
    busy={busy}
    initialFocus="input[type=radio]:checked"
  >
    <form onSubmit={(event) => { event.preventDefault(); submit(); }} noValidate>
      <label htmlFor={fieldId} className="mb-2 block text-sm font-medium text-text-primary">{toChannel ? "Message" : "Remind me about"}</label>
      <textarea id={fieldId} value={value} onChange={(event) => setValue(event.target.value)} rows={2} disabled={busy}
        aria-invalid={attempted && Boolean(textProblem)} aria-describedby={attempted && textProblem ? `${fieldId}-problem` : undefined} className={`${fieldClasses} resize-y`} />
      {attempted && textProblem ? <p id={`${fieldId}-problem`} className="m-0 mt-1.5 text-sm text-danger">{textProblem}</p> : null}
      <div className="mt-4">
        <TimePicker legend="When" presets={presets} choice={choice} onChange={setChoice} timeZone={timeZone} bounds={bounds} now={now} disabled={busy} showProblem={attempted} />
      </div>
      {error ? <p role="alert" className="mt-3 rounded-[10px] border-l-2 border-danger bg-surface-subtle px-3 py-2 text-sm text-danger">{error}</p> : null}
      <div className="mt-6 flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy} icon={busy ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : <BellRing size={16} aria-hidden="true" />}>
          {busy ? "Saving..." : toChannel ? "Schedule message" : "Set reminder"}
        </Button>
      </div>
    </form>
  </Modal></DialogLayer>;
}
