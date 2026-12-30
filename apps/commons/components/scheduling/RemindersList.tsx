"use client";

import { Menu, Portal } from "@chakra-ui/react";
import Link from "next/link";
import { AlarmClock, BellRing, Check, ChevronDown, LoaderCircle, Pencil, Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";

import { REMINDER_NOTE_MAX, type ReminderItem } from "@repo/validators/scheduling";
import { Modal } from "@/components/common/Modal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";
import { floatPanelClasses, menuItemClasses } from "@/components/ui/overlay";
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
const fieldClasses = "w-full min-w-0 resize-y rounded-[10px] border border-control-border bg-surface px-3 py-2 text-sm leading-6 text-text-primary placeholder:text-text-muted !outline-none focus-visible:border-focus-ring focus-visible:ring-2 focus-visible:ring-focus-ring/25 disabled:opacity-60";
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
      {error ? <p role="alert" className="mt-3 rounded-[10px] border-l-2 border-danger bg-surface-subtle px-3 py-2 text-sm text-danger">{error}</p> : null}
      <div className="mt-5 flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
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
      {error ? <p role="alert" className="mt-3 rounded-[10px] border-l-2 border-danger bg-surface-subtle px-3 py-2 text-sm text-danger">{error}</p> : null}
      <div className="mt-5 flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy} icon={busy ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : <BellRing size={16} aria-hidden="true" />}>{busy ? "Setting..." : "Set reminder"}</Button>
      </div>
    </form>
  </Modal></DialogLayer>;
}

function ReminderRow({ item, workspaceName, timeZone }: { item: Item; workspaceName: string | null; timeZone: string }) {
  const { done, snooze, remove } = useReminderActions();
  const [editing, setEditing] = useState(false);
  const [snoozeOptions, setSnoozeOptions] = useState(() => snoozePresets(new Date(), timeZone));
  const fired = item.status === "FIRED";
  const busy = done.isPending || snooze.isPending || remove.isPending;
  const heading = reminderHeading(item);
  const href = reminderHref(item);
  const error = schedulingError(done.error ?? snooze.error ?? remove.error, "That didn't work. Please try again.");
  return <li className="canopy-row flex min-w-0 flex-col gap-3 border-t border-border-subtle px-4 py-4 first:border-t-0 sm:flex-row sm:items-start sm:px-5">
    <span aria-hidden="true" className={`mt-0.5 hidden size-8 shrink-0 place-items-center rounded-lg sm:grid ${fired ? "bg-attention text-on-attention" : "bg-callout text-brand-link"}`}><BellRing size={15} /></span>
    <div className="min-w-0 flex-1">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-muted">
        {fired ? <StatusPill tone="attention">Due</StatusPill> : null}
        <time dateTime={new Date(item.remindAt).toISOString()} title={formatFull(item.remindAt, timeZone)} className="font-semibold text-text-secondary">{formatWhen(item.remindAt, timeZone)}</time>
        {item.target ? <><span aria-hidden="true">·</span><span>{KIND_LABEL[item.target.kind]}</span></> : null}
        {workspaceName ? <><span aria-hidden="true">·</span><span>{workspaceName}</span></> : null}
        {item.snoozeCount ? <><span aria-hidden="true">·</span><span>Snoozed {item.snoozeCount === 1 ? "once" : `${item.snoozeCount} times`}</span></> : null}
      </p>
      <p className="mt-1.5 wrap-anywhere text-[0.9375rem] font-medium leading-relaxed text-text-primary">
        {href ? <Link href={href} className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">{heading}</Link> : heading}
      </p>
      {item.note && item.preview ? <p className="mt-1 line-clamp-2 wrap-anywhere text-sm text-text-secondary">{item.preview}</p> : null}
      {item.target && !item.accessible && item.note ? <p className="mt-1 text-sm text-text-muted">{NO_ACCESS}</p> : null}
      {error ? <p role="alert" className="mt-1.5 text-sm text-danger">{error}</p> : null}
    </div>
    <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:justify-end">
      <Button variant="secondary" size="sm" disabled={busy} onClick={() => done.mutate({ reminderId: item.id })} icon={<Check size={14} aria-hidden="true" />} aria-label={`Mark reminder done: ${heading}`}>Done</Button>
      {fired ? <Menu.Root positioning={{ placement: "bottom-end", strategy: "fixed" }} onOpenChange={(details) => { if (details.open) setSnoozeOptions(snoozePresets(new Date(), timeZone)); }}>
        <Menu.Trigger asChild>
          <Button variant="secondary" size="sm" disabled={busy} aria-label={`Snooze reminder: ${heading}`} icon={<AlarmClock size={14} aria-hidden="true" />}>Snooze <ChevronDown size={13} aria-hidden="true" /></Button>
        </Menu.Trigger>
        <Portal>
          <Menu.Positioner className="z-50">
            <Menu.Content unstyled className={`${floatPanelClasses} min-w-52 p-1`}>
              {snoozeOptions.map((option) => <Menu.Item key={option.id} value={option.id} onSelect={() => snooze.mutate({ reminderId: item.id, until: option.at })} unstyled className={`${menuItemClasses} cursor-pointer justify-between`}>
                <span>{option.label}</span><span className="text-xs text-text-muted">{formatWhen(option.at, timeZone)}</span>
              </Menu.Item>)}
            </Menu.Content>
          </Menu.Positioner>
        </Portal>
      </Menu.Root> : null}
      <Button variant="ghost" size="sm" disabled={busy} onClick={() => setEditing(true)} icon={<Pencil size={14} aria-hidden="true" />} aria-label={`Edit reminder: ${heading}`}>Edit</Button>
      <Button variant="ghost" size="sm" disabled={busy} onClick={() => { if (window.confirm("Delete this reminder?")) remove.mutate({ reminderId: item.id }); }} icon={<Trash2 size={14} aria-hidden="true" />} aria-label={`Delete reminder: ${heading}`}>Delete</Button>
    </div>
    {editing ? <EditReminderDialog item={item} onClose={() => setEditing(false)} /> : null}
  </li>;
}

export function RemindersList() {
  const list = useReminderList();
  const workspaces = useWorkspaceList();
  const [creating, setCreating] = useState(false);
  const timeZone = viewerTimeZone();
  const names = new Map((workspaces.data?.items ?? []).map((workspace) => [workspace.workspaceId, workspace.name]));
  const items: Item[] = list.data ?? [];
  // Due: the most recent first. Upcoming: the soonest first.
  const due = items.filter((item) => item.status === "FIRED").sort((a, b) => new Date(b.firedAt ?? b.remindAt).getTime() - new Date(a.firedAt ?? a.remindAt).getTime());
  const upcoming = items.filter((item) => item.status === "PENDING");
  const section = (id: string, title: string, rows: Item[]) => <section aria-labelledby={id}>
    <h2 id={id} className="mb-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">{title} · {rows.length}</h2>
    <ul aria-label={title === "Due" ? "Due reminders" : "Upcoming reminders"} className="canopy-rise overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-card">
      {rows.map((item) => <ReminderRow key={item.id} item={item} workspaceName={names.get(item.workspaceId) ?? null} timeZone={timeZone} />)}
    </ul>
  </section>;
  return <div className="w-full min-w-0 pb-12">
    <ScheduledHeader
      current="reminders"
      description="Reminders you set with Remind me or /remind, in every workspace. Only you can see them. When one is due it waits in Needs you until you mark it done."
      action={<Button variant="primary" onClick={() => setCreating(true)} icon={<Plus size={16} aria-hidden="true" />}>New reminder</Button>}
    />
    <div className="mt-6 space-y-8">
      {list.isLoading ? <LoadingState label="Loading reminders..." /> : null}
      {list.error && !list.data ? <ErrorState title="Could not load reminders" onRetry={() => void list.refetch()} retrying={list.isFetching} /> : null}
      {list.data && !items.length ? <div className="rounded-2xl border border-dashed border-border px-6 py-9">
        <span aria-hidden="true" className="grid size-10 place-items-center rounded-xl bg-callout text-brand-link"><BellRing size={18} /></span>
        <h2 className="mt-4 font-serif text-[1.5rem] leading-tight text-text-primary">No reminders</h2>
        <p className="mt-1 text-sm leading-6 text-text-secondary">{EMPTY_COPY.reminders}</p>
      </div> : null}
      {due.length ? section("reminders-due-heading", "Due", due) : null}
      {upcoming.length ? section("reminders-upcoming-heading", "Upcoming", upcoming) : null}
    </div>
    {creating ? <NewReminderDialog onClose={() => setCreating(false)} /> : null}
  </div>;
}
