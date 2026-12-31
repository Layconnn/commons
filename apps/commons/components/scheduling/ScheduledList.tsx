"use client";

import Link from "next/link";
import { CalendarClock, Copy, CornerDownRight, Hash, LoaderCircle, MessageSquare, Pencil, Send, TriangleAlert, X } from "lucide-react";
import { useId, useState } from "react";

import type { ScheduledItem } from "@repo/validators/scheduling";
import { MESSAGE_MAX } from "@repo/validators/message";
import { Modal } from "@/components/common/Modal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";
import { useScheduleActions, useScheduledList } from "@/hooks/useScheduling";
import { EMPTY_COPY, scheduledFailureText } from "@/lib/realtime/labels";

import { DialogLayer } from "./DialogLayer";
import { ScheduledHeader } from "./ScheduledHeader";
import { schedulingError } from "./schedulingErrors";
import { resolveChoice, TimePicker, useTimeChoice } from "./TimePicker";
import { formatFull, formatWhen, SEND_LATER_BOUNDS, sendLaterPresets, viewerTimeZone } from "./times";

// Scheduled messages (F11, FR-42, FR-44): pending ones by time with their
// destination, each editable (text and time), sendable now or cancellable;
// failed ones with the reason, their text kept to copy, and Dismiss.

type Item = Omit<ScheduledItem, "sendAt" | "createdAt"> & { sendAt: Date | string; createdAt: Date | string };

const fieldClasses = "w-full min-w-0 resize-y rounded-[10px] border border-control-border bg-surface px-3 py-2 text-sm leading-6 text-text-primary !outline-none focus-visible:border-focus-ring focus-visible:ring-2 focus-visible:ring-focus-ring/25 disabled:opacity-60";

export function destinationHref(item: Pick<Item, "workspaceId" | "destination">): string {
  return item.destination.kind === "conversation"
    ? `/workspace/${item.workspaceId}/c/${item.destination.conversationId}`
    : `/workspace/${item.workspaceId}/discussions/${item.destination.discussionId}`;
}

function DestinationIcon({ item }: { item: Item }) {
  if (item.destination.kind === "discussion") return item.destination.parentCommentId ? <CornerDownRight size={15} /> : <MessageSquare size={15} />;
  return item.destination.label.startsWith("#") ? <Hash size={15} /> : <MessageSquare size={15} />;
}

function EditDialog({ item, onClose }: { item: Item; onClose: () => void }) {
  const timeZone = viewerTimeZone();
  const bodyId = useId();
  const { now, presets, choice, setChoice } = useTimeChoice(sendLaterPresets, timeZone, new Date(item.sendAt));
  const { edit } = useScheduleActions();
  const [body, setBody] = useState(item.body);
  const [attempted, setAttempted] = useState(false);
  const busy = edit.isPending;
  const submit = () => {
    setAttempted(true);
    if (!body.trim()) return;
    const { at, problem } = resolveChoice(choice, presets, timeZone, SEND_LATER_BOUNDS);
    // An unchanged custom time keeps the scheduled one, even when it is close.
    const sameTime = choice.preset === "custom" && at && Math.abs(at.getTime() - new Date(item.sendAt).getTime()) < 60_000;
    if (!sameTime && (!at || problem)) return;
    edit.mutate({ scheduledId: item.id, body, ...(sameTime ? {} : { sendAt: at!, timeZone }) }, { onSuccess: onClose });
  };
  const error = schedulingError(edit.error, "The scheduled message could not be saved. Please try again.");
  return <DialogLayer><Modal title="Edit scheduled message" description={<>To {item.destination.label} · {item.workspaceName}</>} onClose={onClose} busy={busy} initialFocus="textarea">
    <form onSubmit={(event) => { event.preventDefault(); submit(); }} noValidate>
      <label htmlFor={bodyId} className="mb-1.5 block text-sm font-medium text-text-primary">Message</label>
      <textarea id={bodyId} value={body} onChange={(event) => setBody(event.target.value)} maxLength={MESSAGE_MAX} rows={4} disabled={busy} aria-invalid={attempted && !body.trim()} aria-describedby={attempted && !body.trim() ? `${bodyId}-error` : undefined} className={fieldClasses} />
      {attempted && !body.trim() ? <p id={`${bodyId}-error`} role="alert" className="mt-1 text-sm text-danger">Write a message.</p> : null}
      <div className="mt-4">
        <TimePicker legend="When" presets={presets} choice={choice} onChange={setChoice} timeZone={timeZone} bounds={SEND_LATER_BOUNDS} now={now} disabled={busy} showProblem={attempted} />
      </div>
      {error ? <p role="alert" className="mt-3 rounded-[10px] border-l-2 border-danger bg-surface-subtle px-3 py-2 text-sm text-danger">{error}</p> : null}
      <div className="mt-6 flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy} icon={busy ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : undefined}>{busy ? "Saving..." : "Save changes"}</Button>
      </div>
    </form>
  </Modal></DialogLayer>;
}

function ScheduledRow({ item, timeZone }: { item: Item; timeZone: string }) {
  const { sendNow, cancel } = useScheduleActions();
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const failed = item.status === "FAILED";
  const busy = sendNow.isPending || cancel.isPending;
  const error = schedulingError(sendNow.error ?? cancel.error, "That didn't work. Please try again.");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(item.body);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 3_000);
    } catch {
      setCopied(false);
    }
  };
  return <li className="canopy-row flex min-w-0 flex-col gap-3 border-t border-border-subtle px-4 py-4 first:border-t-0 sm:flex-row sm:items-start sm:px-5">
    <span aria-hidden="true" className={`mt-0.5 hidden size-8 shrink-0 place-items-center rounded-lg sm:grid ${failed ? "bg-danger/10 text-danger" : "bg-callout text-brand-link"}`}>{failed ? <TriangleAlert size={15} /> : <DestinationIcon item={item} />}</span>
    <div className="min-w-0 flex-1">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-muted">
        {failed ? <StatusPill tone="attention">Not sent</StatusPill> : <time dateTime={new Date(item.sendAt).toISOString()} title={formatFull(item.sendAt, timeZone)} className="font-semibold text-text-secondary">{formatWhen(item.sendAt, timeZone)}</time>}
        <span>to <Link href={destinationHref(item)} className="font-medium text-brand-link underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">{item.destination.label}</Link></span>
        <span aria-hidden="true">·</span><span>{item.workspaceName}</span>
      </p>
      <p className="mt-1.5 line-clamp-4 whitespace-pre-line wrap-anywhere text-[0.9375rem] leading-relaxed text-text-primary">{item.body}</p>
      {failed && item.failureReason ? <p className="mt-1.5 text-sm text-danger">{scheduledFailureText(item.failureReason, item.destination.label)}</p> : null}
      {error ? <p role="alert" className="mt-1.5 text-sm text-danger">{error}</p> : null}
      {copied ? <p role="status" className="mt-1.5 text-xs font-medium text-success">Copied.</p> : null}
    </div>
    <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:justify-end">
      {failed ? <>
        <Button variant="secondary" size="sm" onClick={() => void copy()} icon={<Copy size={14} aria-hidden="true" />} aria-label={`Copy text of the message to ${item.destination.label}`}>Copy text</Button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => cancel.mutate({ scheduledId: item.id })} icon={<X size={14} aria-hidden="true" />} aria-label={`Dismiss the message to ${item.destination.label}`}>Dismiss</Button>
      </> : <>
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => setEditing(true)} icon={<Pencil size={14} aria-hidden="true" />} aria-label={`Edit the message to ${item.destination.label}`}>Edit</Button>
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => sendNow.mutate({ scheduledId: item.id })} icon={sendNow.isPending ? <LoaderCircle size={14} className="animate-spin" aria-hidden="true" /> : <Send size={14} aria-hidden="true" />} aria-label={`Send now: the message to ${item.destination.label}`}>{sendNow.isPending ? "Sending..." : "Send now"}</Button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => { if (window.confirm("Cancel this scheduled message? Its text will be deleted.")) cancel.mutate({ scheduledId: item.id }); }} icon={<X size={14} aria-hidden="true" />} aria-label={`Cancel the message to ${item.destination.label}`}>Cancel</Button>
      </>}
    </div>
    {editing ? <EditDialog item={item} onClose={() => setEditing(false)} /> : null}
  </li>;
}

export function ScheduledList() {
  const list = useScheduledList();
  const timeZone = viewerTimeZone();
  const items: Item[] = list.data ?? [];
  const failed = items.filter((item) => item.status === "FAILED");
  const pending = items.filter((item) => item.status === "PENDING");
  return <div className="w-full min-w-0 pb-12">
    <ScheduledHeader current="messages" description="Messages you scheduled with Send later, in every workspace. Only you can see them. Each is posted as you at its time." />
    <div className="mt-6 space-y-8">
      {list.isLoading ? <LoadingState label="Loading scheduled messages..." /> : null}
      {list.error && !list.data ? <ErrorState title="Could not load scheduled messages" onRetry={() => void list.refetch()} retrying={list.isFetching} /> : null}
      {list.data && !items.length ? <div className="rounded-2xl border border-dashed border-border px-6 py-9">
        <span aria-hidden="true" className="grid size-10 place-items-center rounded-xl bg-callout text-brand-link"><CalendarClock size={18} /></span>
        <h2 className="mt-4 font-serif text-[1.5rem] leading-tight text-text-primary">Nothing scheduled</h2>
        <p className="mt-1 text-sm leading-6 text-text-secondary">{EMPTY_COPY.scheduled}</p>
      </div> : null}
      {failed.length ? <section aria-labelledby="scheduled-failed-heading">
        <h2 id="scheduled-failed-heading" className="mb-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">Not sent · {failed.length}</h2>
        <ul aria-label="Messages not sent" className="canopy-rise overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-card">{failed.map((item) => <ScheduledRow key={item.id} item={item} timeZone={timeZone} />)}</ul>
      </section> : null}
      {pending.length ? <section aria-labelledby="scheduled-pending-heading">
        <h2 id="scheduled-pending-heading" className="mb-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">Scheduled · {pending.length}</h2>
        <ul aria-label="Scheduled messages" className="canopy-rise overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-card">{pending.map((item) => <ScheduledRow key={item.id} item={item} timeZone={timeZone} />)}</ul>
      </section> : null}
    </div>
  </div>;
}
