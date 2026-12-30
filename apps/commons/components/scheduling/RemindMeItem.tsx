"use client";

import { Menu } from "@chakra-ui/react";
import Link from "next/link";
import { BellRing, LoaderCircle } from "lucide-react";
import { useId, useState } from "react";

import { REMINDER_NOTE_MAX } from "@repo/validators/scheduling";
import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { menuItemClasses } from "@/components/ui/overlay";
import { useReminderActions } from "@/hooks/useScheduling";

import { DialogLayer } from "./DialogLayer";
import { schedulingError } from "./schedulingErrors";
import { resolveChoice, TimePicker, useTimeChoice } from "./TimePicker";
import { formatFull, formatWhen, REMINDER_BOUNDS, reminderPresets, viewerTimeZone } from "./times";

// "Remind me" on a message, reply, discussion or decision (F12, FR-45): a menu
// item in menus, a button elsewhere. Both open the same dialog: in 20
// minutes, 1 hour, 3 hours, tomorrow at 09:00, next week, or a custom time,
// and an optional note.
export type RemindMeTarget = { messageId: string } | { commentId: string } | { discussionId: string } | { decisionId: string };

export type RemindMeItemProps = {
  workspaceId: string;
  target: RemindMeTarget;
  variant: "menu" | "button";
};

const fieldClasses = "w-full min-w-0 resize-y rounded-[10px] border border-control-border bg-surface px-3 py-2 text-sm leading-6 text-text-primary placeholder:text-text-muted !outline-none focus-visible:border-focus-ring focus-visible:ring-2 focus-visible:ring-focus-ring/25 disabled:opacity-60";

const NOUN: Record<string, string> = { messageId: "message", commentId: "reply", discussionId: "discussion", decisionId: "decision" };

export function RemindMeDialog({ workspaceId, target, onClose }: { workspaceId: string; target: RemindMeTarget; onClose: () => void }) {
  const timeZone = viewerTimeZone();
  const noteId = useId();
  const { now, presets, choice, setChoice } = useTimeChoice(reminderPresets, timeZone);
  const { create } = useReminderActions();
  const [note, setNote] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [setFor, setSetFor] = useState<Date | null>(null);
  const busy = create.isPending;
  const noun = NOUN[Object.keys(target)[0] ?? ""] ?? "item";
  const submit = () => {
    setAttempted(true);
    const { at, problem } = resolveChoice(choice, presets, timeZone, REMINDER_BOUNDS);
    if (!at || problem) return;
    create.mutate({ workspaceId, ...target, remindAt: at, ...(note.trim() ? { note: note.trim() } : {}) }, { onSuccess: (item) => setSetFor(new Date(item.remindAt)) });
  };
  const error = schedulingError(create.error, "The reminder could not be set. Please try again.");

  if (setFor) {
    return <DialogLayer><Modal title="Reminder set" onClose={onClose} initialFocus="[data-autofocus]">
      <p role="status" className="text-sm leading-6 text-text-secondary">
        We&apos;ll remind you about this {noun} <span className="font-medium text-text-primary" title={formatFull(setFor, timeZone)}>{formatWhen(setFor, timeZone)}</span>.
      </p>
      <div className="mt-6 flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
        <Link href="/scheduled/reminders" onClick={onClose} className="inline-flex min-h-9 items-center justify-center rounded-[9px] px-3.5 text-[0.8125rem] font-medium text-brand-link hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring">View reminders</Link>
        <Button variant="primary" onClick={onClose} data-autofocus>Done</Button>
      </div>
    </Modal></DialogLayer>;
  }

  return <DialogLayer><Modal title="Remind me" description={`Commons will remind you about this ${noun}. Only you can see your reminders.`} onClose={onClose} busy={busy} initialFocus="input[type=radio]:checked">
    <form onSubmit={(event) => { event.preventDefault(); submit(); }} noValidate>
      <TimePicker legend="When" presets={presets} choice={choice} onChange={setChoice} timeZone={timeZone} bounds={REMINDER_BOUNDS} now={now} disabled={busy} showProblem={attempted} />
      <div className="mt-4">
        <label htmlFor={noteId} className="mb-1.5 block text-sm font-medium text-text-primary">Note (optional)</label>
        <textarea id={noteId} value={note} onChange={(event) => setNote(event.target.value)} maxLength={REMINDER_NOTE_MAX} rows={2} disabled={busy} placeholder="What should you do?" aria-describedby={`${noteId}-count`} className={fieldClasses} />
        <p id={`${noteId}-count`} className="mt-1 text-right text-xs text-text-muted">{note.length}/{REMINDER_NOTE_MAX}</p>
      </div>
      {error ? <p role="alert" className="mt-3 rounded-[10px] border-l-2 border-danger bg-surface-subtle px-3 py-2 text-sm text-danger">{error}</p> : null}
      <div className="mt-5 flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy} icon={busy ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : <BellRing size={16} aria-hidden="true" />}>
          {busy ? "Setting..." : "Set reminder"}
        </Button>
      </div>
    </form>
  </Modal></DialogLayer>;
}

export function RemindMeItem({ workspaceId, target, variant }: RemindMeItemProps) {
  const [open, setOpen] = useState(false);
  const dialog = open ? <RemindMeDialog workspaceId={workspaceId} target={target} onClose={() => setOpen(false)} /> : null;
  if (variant === "menu") {
    return <>
      {/* The menu closes and returns focus to its button first; the dialog
          then opens and takes focus. */}
      <Menu.Item value="remind-me" onSelect={() => window.setTimeout(() => setOpen(true), 0)} unstyled className={`${menuItemClasses} cursor-pointer`}>
        <BellRing size={15} aria-hidden="true" /> Remind me
      </Menu.Item>
      {dialog}
    </>;
  }
  return <>
    <Button variant="secondary" size="md" onClick={() => setOpen(true)} icon={<BellRing size={15} aria-hidden="true" />}>Remind me</Button>
    {dialog}
  </>;
}
