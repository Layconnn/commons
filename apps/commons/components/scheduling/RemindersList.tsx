"use client";

import { AlarmClock, ArrowUpRight, BellRing, Check, LoaderCircle, Pencil, Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";

import { REMINDER_NOTE_MAX, type ReminderItem } from "@repo/validators/scheduling";
import { ActionModal } from "@/components/common/ActionModal";
import { Modal } from "@/components/common/Modal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { useListNotice } from "@/components/common/useListNotice";
import { Button } from "@/components/ui/Button";
import { DataTable, RowLink, RowTitle } from "@/components/ui/DataTable";
import { useReminderActions, useReminderList } from "@/hooks/useScheduling";
import { useWorkspaceList } from "@/hooks/useWorkspace";
import { EMPTY_COPY } from "@/lib/realtime/labels";

import { DialogLayer } from "./DialogLayer";
import { ScheduledHeader } from "./ScheduledHeader";
import { schedulingError } from "./schedulingErrors";
import { resolveChoice, TimePicker, useTimeChoice } from "./TimePicker";
import { formatFull, formatWhen, REMINDER_BOUNDS, reminderPresets, snoozePresets, viewerTimeZone } from "./times";

// Reminders (F12, FR-47): fired ones not yet done ("Due"), then upcoming
// ones by time. Each can be edited (time and note), done, snoozed or
// deleted; a free-standing reminder is made here with a note.

type Item = Omit<ReminderItem, "remindAt" | "firedAt" | "createdAt"> & { remindAt: Date | string; firedAt: Date | string | null; createdAt: Date | string };

const NO_ACCESS = "You no longer have access to this item.";
const fieldClasses = "w-full min-w-0 resize-y rounded-sm border border-control-border bg-surface px-3 py-2 text-sm leading-6 text-text-primary placeholder:text-text-muted !outline-none disabled:opacity-60";
const KIND_LABEL = { message: "Message", comment: "Reply", discussion: "Discussion", decision: "Decision" } as const;

export function reminderHref(item: Pick<Item, "workspaceId" | "target" | "accessible">): string | null {
  const target = item.target;
  if (!target || !item.accessible) return null;
  const base = `/workspace/${item.workspaceId}`;
  if (target.kind === "message") return target.conversationId ? `${base}/c/${target.conversationId}?m=${target.id}` : null;
  if (target.kind === "comment") return target.discussionId ? `${base}/discussions/${target.discussionId}#comment-${target.id}` : null;
  if (target.kind === "discussion") return `${base}/discussions/${target.id}`;
  return `${base}/decisions/${target.id}`;
}

export function reminderHeading(item: Pick<Item, "note" | "preview" | "target">): string {
  return item.note ?? item.preview ?? (item.target ? NO_ACCESS : "Reminder");
}

function NoteField({ id, value, onChange, disabled, required, showError }: { id: string; value: string; onChange: (value: string) => void; disabled: boolean; required: boolean; showError: boolean }) {
  const missing = required && showError && !value.trim();
  return <div className="mt-4">
    <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-text-primary">{required ? "What to remind you about" : "Note (optional)"}</label>
    <textarea id={id} value={value} onChange={(event) => onChange(event.target.value)} maxLength={REMINDER_NOTE_MAX} rows={2} disabled={disabled} aria-invalid={missing} aria-describedby={`${id}-count${missing ? ` ${id}-error` : ""}`} className={fieldClasses} />
    <p id={`${id}-count`} className="mt-1 text-right text-xs text-text-muted">{value.length}/{REMINDER_NOTE_MAX}</p>
    {missing ? <p id={`${id}-error`} role="alert" className="text-sm text-danger">Write what to remind you about.</p> : null}
  </div>;
}

function EditReminderDialog({ item, onClose }: { item: Item; onClose: () => void }) {
  const timeZone = viewerTimeZone();
  const noteId = useId();
  const { now, presets, choice, setChoice } = useTimeChoice(reminderPresets, timeZone, item.status === "PENDING" ? new Date(item.remindAt) : undefined);
  const { edit } = useReminderActions();
  const [note, setNote] = useState(item.note ?? "");
  const [attempted, setAttempted] = useState(false);
  const busy = edit.isPending;
  const noteRequired = !item.target;
  const submit = () => {
    setAttempted(true);
    if (noteRequired && !note.trim()) return;
    const { at, problem } = resolveChoice(choice, presets, timeZone, REMINDER_BOUNDS);
    const sameTime = item.status === "PENDING" && choice.preset === "custom" && at && Math.abs(at.getTime() - new Date(item.remindAt).getTime()) < 60_000;
    if (!sameTime && (!at || problem)) return;
    edit.mutate({ reminderId: item.id, note: note.trim() ? note.trim() : null, ...(sameTime ? {} : { remindAt: at! }) }, { onSuccess: onClose });
  };
  const error = schedulingError(edit.error, "The reminder could not be saved. Please try again.");
  return <DialogLayer><Modal title="Edit reminder" onClose={onClose} busy={busy} initialFocus="input[type=radio]:checked">
    <form onSubmit={(event) => { event.preventDefault(); submit(); }} noValidate>
      <TimePicker legend="When" presets={presets} choice={choice} onChange={setChoice} timeZone={timeZone} bounds={REMINDER_BOUNDS} now={now} disabled={busy} showProblem={attempted} />
      <NoteField id={noteId} value={note} onChange={setNote} disabled={busy} required={noteRequired} showError={attempted} />
      {error ? <p role="alert" className="mt-3 rounded-sm border-l-2 border-danger bg-surface-subtle px-3 py-2 text-sm text-danger">{error}</p> : null}
      <div className="mt-5 flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy} icon={busy ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : undefined}>{busy ? "Saving..." : "Save reminder"}</Button>
      </div>
    </form>
  </Modal></DialogLayer>;
}

function NewReminderDialog({ onClose }: { onClose: () => void }) {
  const timeZone = viewerTimeZone();
  const noteId = useId();
  const workspaceFieldId = useId();
  const workspaces = useWorkspaceList();
  const options = workspaces.data?.items ?? [];
  const { now, presets, choice, setChoice } = useTimeChoice(reminderPresets, timeZone);
  const { create } = useReminderActions();
  const [note, setNote] = useState("");
  const [workspaceId, setWorkspaceId] = useState("");
  const [attempted, setAttempted] = useState(false);
  const busy = create.isPending;
  const chosenWorkspace = workspaceId || options[0]?.workspaceId || "";
  const submit = () => {
    setAttempted(true);
    if (!note.trim() || !chosenWorkspace) return;
    const { at, problem } = resolveChoice(choice, presets, timeZone, REMINDER_BOUNDS);
    if (!at || problem) return;
    create.mutate({ workspaceId: chosenWorkspace, note: note.trim(), remindAt: at }, { onSuccess: onClose });
  };
  const error = schedulingError(create.error, "The reminder could not be set. Please try again.");
  return <DialogLayer><Modal title="New reminder" description="A reminder of your own, with a note. Only you can see it." onClose={onClose} busy={busy} initialFocus="textarea">
    <form onSubmit={(event) => { event.preventDefault(); submit(); }} noValidate>
      <NoteField id={noteId} value={note} onChange={setNote} disabled={busy} required showError={attempted} />
      {options.length > 1 ? <div className="mt-1 mb-4">
        <label htmlFor={workspaceFieldId} className="mb-1.5 block text-sm font-medium text-text-primary">Workspace</label>
        <select id={workspaceFieldId} value={chosenWorkspace} onChange={(event) => setWorkspaceId(event.target.value)} disabled={busy} className={fieldClasses}>
          {options.map((workspace) => <option key={workspace.workspaceId} value={workspace.workspaceId}>{workspace.name}</option>)}
        </select>
      </div> : null}
      <TimePicker legend="When" presets={presets} choice={choice} onChange={setChoice} timeZone={timeZone} bounds={REMINDER_BOUNDS} now={now} disabled={busy} showProblem={attempted} />
      {attempted && !chosenWorkspace ? <p role="alert" className="mt-3 text-sm text-danger">Join a workspace to set reminders.</p> : null}
      {error ? <p role="alert" className="mt-3 rounded-sm border-l-2 border-danger bg-surface-subtle px-3 py-2 text-sm text-danger">{error}</p> : null}
      <div className="mt-5 flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy} icon={busy ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : <BellRing size={16} aria-hidden="true" />}>{busy ? "Setting..." : "Set reminder"}</Button>
      </div>
    </form>
  </Modal></DialogLayer>;
}

type Kind = "done" | "snooze" | "edit" | "delete";
type Say = (text: string) => void;

const snoozed = (count: number) => count ? count === 1 ? "Once" : `${count} times` : "Never";

function ReminderTable({ label, items, due, names, timeZone, say }: { label: string; items: Item[]; due: boolean; names: Map<string, string>; timeZone: string; say: Say }) {
  const [dialog, setDialog] = useState<{ kind: Kind; id: string } | null>(null);
  // Follows the list, so a reminder that is done elsewhere closes its dialog.
  const current = dialog ? items.find((item) => item.id === dialog.id) : undefined;
  const close = () => setDialog(null);
  const finish = (text: string) => () => { close(); say(text); };
  const time = (item: Item, text: string) => <time dateTime={new Date(item.remindAt).toISOString()}>{text}</time>;
  const about = (item: Item) => item.target ? item.accessible ? item.preview ?? "No text" : NO_ACCESS : "Nothing: a note of your own";

  return <>
    <DataTable
      label={label}
      rows={items}
      rowKey={(item) => item.id}
      rowName={reminderHeading}
      columns={[
        { key: "reminder", header: "Reminder", cell: (item) => {
          const href = reminderHref(item);
          const heading = reminderHeading(item);
          return <RowTitle>{href ? <RowLink href={href}>{heading}</RowLink> : heading}</RowTitle>;
        } },
        { key: "when", header: due ? "Was due" : "When", width: "w-44", from: "sm", cell: (item) => time(item, formatWhen(item.remindAt, timeZone)), detail: (item) => time(item, formatFull(item.remindAt, timeZone)) },
        { key: "kind", header: "Type", width: "w-28", from: "lg", cell: (item) => item.target ? KIND_LABEL[item.target.kind] : "Note" },
        { key: "workspace", header: "Workspace", width: "w-36", from: "xl", cell: (item) => names.get(item.workspaceId) ?? "Not shown" },
        { key: "about", header: "About", width: "w-64", from: "2xl", cell: about },
        { key: "snoozed", header: "Snoozed", from: "details", cell: (item) => snoozed(item.snoozeCount) },
      ]}
      button={(item) => ({ key: "done", label: "Done", icon: Check, onSelect: () => setDialog({ kind: "done", id: item.id }) })}
      actions={(item) => {
        const href = reminderHref(item);
        const open = (kind: Kind) => () => setDialog({ kind, id: item.id });
        return [
          ...(href ? [{ key: "open", label: "Open", icon: ArrowUpRight, href }] : []),
          ...(due ? [{ key: "snooze", label: "Snooze", icon: AlarmClock, onSelect: open("snooze") }] : []),
          { key: "edit", label: "Edit", icon: Pencil, onSelect: open("edit") },
          { key: "delete", label: "Delete reminder", icon: Trash2, danger: true, onSelect: open("delete") },
        ];
      }}
    />
    {current && dialog?.kind === "done" ? <DoneDialog item={current} onClose={close} onDone={finish("Reminder done.")} /> : null}
    {current && dialog?.kind === "snooze" ? <SnoozeDialog item={current} timeZone={timeZone} onClose={close} onDone={finish("Reminder snoozed.")} /> : null}
    {current && dialog?.kind === "edit" ? <EditReminderDialog item={current} onClose={close} /> : null}
    {current && dialog?.kind === "delete" ? <DeleteReminderDialog item={current} onClose={close} onDone={finish("Reminder deleted.")} /> : null}
  </>;
}

type DialogProps = { item: Item; onClose: () => void; onDone: () => void };
const FAILED = "That did not work. Please try again.";

function DoneDialog({ item, onClose, onDone }: DialogProps) {
  const { done } = useReminderActions();
  return <ActionModal title="Mark as done?" description={`“${reminderHeading(item)}” leaves your reminders.`} confirmLabel="Mark as done" busy={done.isPending} error={schedulingError(done.error, FAILED)} onClose={onClose}
    onConfirm={() => done.mutate({ reminderId: item.id }, { onSuccess: onDone })} />;
}

function SnoozeDialog({ item, timeZone, onClose, onDone }: DialogProps & { timeZone: string }) {
  const { snooze } = useReminderActions();
  const name = useId();
  const [options] = useState(() => snoozePresets(new Date(), timeZone));
  const [choice, setChoice] = useState(options[0]!.id);
  return <ActionModal title="Snooze reminder" description={`“${reminderHeading(item)}” comes back later.`} confirmLabel="Snooze" busyLabel="Snoozing…" busy={snooze.isPending} error={schedulingError(snooze.error, FAILED)} onClose={onClose}
    onConfirm={() => snooze.mutate({ reminderId: item.id, until: options.find((option) => option.id === choice)!.at }, { onSuccess: onDone })}>
    <fieldset className="m-0 space-y-1 border-0 p-0">
      <legend className="sr-only">Snooze for</legend>
      {options.map((option) => <label key={option.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-sm px-2 text-sm hover:bg-surface-hover">
        <input type="radio" name={name} value={option.id} checked={choice === option.id} onChange={() => setChoice(option.id)} className="size-4 accent-[var(--color-brand-action)]" />
        <span className="flex-1 font-semibold text-text-primary">{option.label}</span>
        <span className="text-text-muted">{formatWhen(option.at, timeZone)}</span>
      </label>)}
    </fieldset>
  </ActionModal>;
}

function DeleteReminderDialog({ item, onClose, onDone }: DialogProps) {
  const { remove } = useReminderActions();
  return <ActionModal title="Delete this reminder?" description={`“${reminderHeading(item)}” is deleted, and you will not be reminded.`} confirmLabel="Delete reminder" busyLabel="Deleting…" danger busy={remove.isPending} error={schedulingError(remove.error, FAILED)} onClose={onClose}
    onConfirm={() => remove.mutate({ reminderId: item.id }, { onSuccess: onDone })} />;
}

export function RemindersList() {
  const list = useReminderList();
  const { say, notice } = useListNotice();
  const workspaces = useWorkspaceList();
  const [creating, setCreating] = useState(false);
  const timeZone = viewerTimeZone();
  const names = new Map((workspaces.data?.items ?? []).map((workspace) => [workspace.workspaceId, workspace.name]));
  const items: Item[] = list.data ?? [];
  // Due: the most recent first. Upcoming: the soonest first.
  const due = items.filter((item) => item.status === "FIRED").sort((a, b) => new Date(b.firedAt ?? b.remindAt).getTime() - new Date(a.firedAt ?? a.remindAt).getTime());
  const upcoming = items.filter((item) => item.status === "PENDING");
  const section = (id: string, title: string, rows: Item[]) => <section aria-labelledby={id}>
    <h2 id={id} className="type-section-title m-0 mb-3">{title} · {rows.length}</h2>
    <div className="canopy-rise"><ReminderTable label={title === "Due" ? "Due reminders" : "Upcoming reminders"} items={rows} due={title === "Due"} names={names} timeZone={timeZone} say={say} /></div>
  </section>;
  return <div className="w-full min-w-0 pb-12">
    <ScheduledHeader
      current="reminders"
      description="Reminders you set with Remind me or /remind, in every workspace. Only you can see them. When one is due it waits in Needs you until you mark it done."
      action={<Button variant="primary" onClick={() => setCreating(true)} icon={<Plus size={16} aria-hidden="true" />}>New reminder</Button>}
    />
    <div className="mt-8 space-y-10">
      {list.isLoading ? <LoadingState label="Loading reminders..." /> : null}
      {list.error && !list.data ? <ErrorState title="Could not load reminders" onRetry={() => void list.refetch()} retrying={list.isFetching} /> : null}
      {list.data && !items.length ? <div>
        <h2 className="type-section-title m-0">No reminders</h2>
        <p className="m-0 mt-2 max-w-[60ch] text-text-secondary">{EMPTY_COPY.reminders}</p>
      </div> : null}
      {due.length ? section("reminders-due-heading", "Due", due) : null}
      {upcoming.length ? section("reminders-upcoming-heading", "Upcoming", upcoming) : null}
    </div>
    {creating ? <NewReminderDialog onClose={() => setCreating(false)} /> : null}
    {notice}
  </div>;
}
