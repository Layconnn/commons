"use client";

import Link from "next/link";
import { Clock3, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";

import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { useScheduleActions } from "@/hooks/useScheduling";

import { DialogLayer } from "./DialogLayer";
import { schedulingError } from "./schedulingErrors";
import { resolveChoice, TimePicker, useTimeChoice } from "./TimePicker";
import { formatFull, formatWhen, SEND_LATER_BOUNDS, sendLaterPresets, viewerTimeZone } from "./times";

// "Send later" next to Send (F11, FR-41): in 30 minutes, tomorrow at 09:00,
// next Monday at 09:00, or a custom time 2 minutes to a year ahead. The
// composer clears and says when it will go, with a link to the list.
export type SendLaterTarget = { conversationId: string } | { discussionId: string; parentCommentId: string | null };

export type SendLaterButtonProps = {
  workspaceId: string;
  target: SendLaterTarget;
  body: string;
  disabled?: boolean;
  // Clears the composer after scheduling.
  onScheduled: () => void;
};

const CONFIRMATION_MS = 12_000;

function SendLaterDialog({ workspaceId, target, body, onClose, onScheduled }: Omit<SendLaterButtonProps, "disabled" | "onScheduled"> & { onClose: () => void; onScheduled: (at: Date) => void }) {
  const timeZone = viewerTimeZone();
  const { now, presets, choice, setChoice } = useTimeChoice(sendLaterPresets, timeZone);
  const { create } = useScheduleActions();
  const [attempted, setAttempted] = useState(false);
  const busy = create.isPending;
  const submit = () => {
    setAttempted(true);
    const { at, problem } = resolveChoice(choice, presets, timeZone, SEND_LATER_BOUNDS);
    if (!at || problem) return;
    const destination = "conversationId" in target
      ? { conversationId: target.conversationId }
      : { discussionId: target.discussionId, ...(target.parentCommentId ? { parentCommentId: target.parentCommentId } : {}) };
    create.mutate({ workspaceId, ...destination, body, sendAt: at, timeZone }, { onSuccess: (item) => onScheduled(new Date(item.sendAt)) });
  };
  const error = schedulingError(create.error, "The message could not be scheduled. Please try again.");
  return <DialogLayer><Modal title="Send later" description="Pick when to send it. It's posted as you, at that time." onClose={onClose} busy={busy} initialFocus="input[type=radio]:checked">
    <form onSubmit={(event) => { event.preventDefault(); submit(); }} noValidate>
      <blockquote className="mb-4 line-clamp-3 wrap-anywhere rounded-xl border border-border-subtle bg-surface-subtle px-3.5 py-2.5 text-sm text-text-secondary">{body}</blockquote>
      <TimePicker legend="When" presets={presets} choice={choice} onChange={setChoice} timeZone={timeZone} bounds={SEND_LATER_BOUNDS} now={now} disabled={busy} showProblem={attempted} />
      {error ? <p role="alert" className="mt-3 rounded-[10px] border-l-2 border-danger bg-surface-subtle px-3 py-2 text-sm text-danger">{error}</p> : null}
      <div className="mt-6 flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy} icon={busy ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : <Clock3 size={16} aria-hidden="true" />}>
          {busy ? "Scheduling..." : "Schedule message"}
        </Button>
      </div>
    </form>
  </Modal></DialogLayer>;
}

export function SendLaterButton({ workspaceId, target, body, disabled, onScheduled }: SendLaterButtonProps) {
  const [open, setOpen] = useState(false);
  const [scheduledAt, setScheduledAt] = useState<Date | null>(null);
  useEffect(() => {
    if (!scheduledAt) return;
    const timer = window.setTimeout(() => setScheduledAt(null), CONFIRMATION_MS);
    return () => window.clearTimeout(timer);
  }, [scheduledAt]);
  const timeZone = viewerTimeZone();
  const empty = !body.trim();
  return <>
    {scheduledAt ? <p role="status" className="mr-auto text-[0.8125rem] text-text-secondary">
      <span title={formatFull(scheduledAt, timeZone)}>Scheduled for {formatWhen(scheduledAt, timeZone)}.</span>{" "}
      <Link href="/scheduled" className="font-medium text-brand-link underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">View scheduled</Link>
    </p> : null}
    <Button
      variant="secondary"
      onClick={() => setOpen(true)}
      disabled={disabled || empty}
      title={empty ? "Write a message to send it later" : undefined}
      className="max-[380px]:w-full"
      icon={<Clock3 size={16} aria-hidden="true" />}
    >
      Send later
    </Button>
    {open ? <SendLaterDialog
      workspaceId={workspaceId}
      target={target}
      body={body}
      onClose={() => setOpen(false)}
      onScheduled={(at) => { setOpen(false); setScheduledAt(at); onScheduled(); }}
    /> : null}
  </>;
}
