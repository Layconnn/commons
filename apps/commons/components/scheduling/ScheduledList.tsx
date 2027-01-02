"use client";

import { ArrowUpRight, Copy, LoaderCircle, Pencil, Send, X } from "lucide-react";
import { useId, useState } from "react";

import type { ScheduledItem } from "@repo/validators/scheduling";
import { MESSAGE_MAX } from "@repo/validators/message";
import { ActionModal } from "@/components/common/ActionModal";
import { Modal } from "@/components/common/Modal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { useListNotice } from "@/components/common/useListNotice";
import { Button } from "@/components/ui/Button";
import { DataTable, RowLink, RowTitle } from "@/components/ui/DataTable";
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

const fieldClasses = "w-full min-w-0 resize-y rounded-sm border border-control-border bg-surface px-3 py-2 text-sm leading-6 text-text-primary !outline-none disabled:opacity-60";

export function destinationHref(item: Pick<Item, "workspaceId" | "destination">): string {
  return item.destination.kind === "conversation"
    ? `/workspace/${item.workspaceId}/c/${item.destination.conversationId}`
    : `/workspace/${item.workspaceId}/discussions/${item.destination.discussionId}`;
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
      {error ? <p role="alert" className="mt-3 rounded-sm border-l-2 border-danger bg-surface-subtle px-3 py-2 text-sm text-danger">{error}</p> : null}
      <div className="mt-6 flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy} icon={busy ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : undefined}>{busy ? "Saving..." : "Save changes"}</Button>
      </div>
    </form>
  </Modal></DialogLayer>;
}

const nameOf = (item: Item) => {
  const text = item.body.replace(/\s+/g, " ").trim();
  return text.length > 80 ? `${text.slice(0, 80).trimEnd()}…` : text;
};

type Kind = "edit" | "send" | "cancel";

// One table: messages that wait, or the ones that could not be sent, which
// keep their text to copy.
function ScheduledTable({ label, items, failed, timeZone, say }: { label: string; items: Item[]; failed: boolean; timeZone: string; say: (text: string) => void }) {
  const [dialog, setDialog] = useState<{ kind: Kind; id: string } | null>(null);
  // Follows the list, so a message that is sent meanwhile closes its dialog.
  const current = dialog ? items.find((item) => item.id === dialog.id) : undefined;
  const close = () => setDialog(null);
  const copy = async (item: Item) => {
    try {
      await navigator.clipboard.writeText(item.body);
      say("Text copied.");
    } catch {
      say("Could not copy the text. Open View details and copy it from there.");
    }
  };
  const reason = (item: Item) => item.failureReason ? scheduledFailureText(item.failureReason, item.destination.label) : "Not sent.";
  const time = (item: Item, text: string) => <time dateTime={new Date(item.sendAt).toISOString()}>{text}</time>;

  return <>
    <DataTable
      label={label}
      rows={items}
      rowKey={(item) => item.id}
      rowName={nameOf}
      columns={[
        { key: "message", header: "Message", cell: (item) => <RowTitle>{item.body}</RowTitle> },
        { key: "text", header: "Full message", from: "details", cell: (item) => <span className="whitespace-pre-line">{item.body}</span> },
        ...(failed ? [{ key: "reason", header: "Why", width: "w-64", from: "lg" as const, cell: (item: Item) => <span className="text-danger">{reason(item)}</span> }] : []),
        { key: "to", header: "To", width: "w-36", from: "sm", cell: (item) => <RowLink href={destinationHref(item)} className="text-brand-link">{item.destination.label}</RowLink> },
        { key: "when", header: failed ? "Was for" : "Sends", width: "w-44", from: failed ? "xl" : "lg", cell: (item) => time(item, formatWhen(item.sendAt, timeZone)), detail: (item) => time(item, formatFull(item.sendAt, timeZone)) },
        { key: "workspace", header: "Workspace", width: "w-36", from: "xl", cell: (item) => item.workspaceName },
      ]}
      button={(item) => failed
        ? { key: "copy", label: "Copy text", icon: Copy, onSelect: () => void copy(item) }
        : { key: "edit", label: "Edit", icon: Pencil, onSelect: () => setDialog({ kind: "edit", id: item.id }) }}
      actions={(item) => [
        { key: "open", label: `Open ${item.destination.label}`, icon: ArrowUpRight, href: destinationHref(item) },
        ...(failed ? [] : [
          { key: "send", label: "Send now", icon: Send, onSelect: () => setDialog({ kind: "send", id: item.id }) },
          { key: "text", label: "Copy text", icon: Copy, onSelect: () => void copy(item) },
        ]),
        { key: "cancel", label: failed ? "Dismiss" : "Cancel message", icon: X, danger: true, onSelect: () => setDialog({ kind: "cancel", id: item.id }) },
      ]}
    />
    {current && dialog?.kind === "edit" ? <EditDialog item={current} onClose={close} /> : null}
    {current && dialog?.kind === "send" ? <SendNowDialog item={current} onClose={close} onDone={() => { close(); say("Message sent."); }} /> : null}
    {current && dialog?.kind === "cancel" ? <CancelDialog item={current} failed={failed} onClose={close} onDone={() => { close(); say(failed ? "Message dismissed." : "Message canceled."); }} /> : null}
  </>;
}

type DialogProps = { item: Item; onClose: () => void; onDone: () => void };

function SendNowDialog({ item, onClose, onDone }: DialogProps) {
  const { sendNow } = useScheduleActions();
  return <ActionModal title="Send this message now?" description={`“${nameOf(item)}” is posted in ${item.destination.label} as you.`} confirmLabel="Send now" busyLabel="Sending…"
    busy={sendNow.isPending} error={schedulingError(sendNow.error, "The message could not be sent. Please try again.")} onClose={onClose}
    onConfirm={() => sendNow.mutate({ scheduledId: item.id }, { onSuccess: onDone })} />;
}

function CancelDialog({ item, failed, onClose, onDone }: DialogProps & { failed: boolean }) {
  const { cancel } = useScheduleActions();
  return <ActionModal title={failed ? "Dismiss this message?" : "Cancel this message?"} description={`“${nameOf(item)}” will not be sent to ${item.destination.label}, and its text is deleted.`}
    confirmLabel={failed ? "Dismiss" : "Cancel message"} busyLabel={failed ? "Dismissing…" : "Canceling…"} danger busy={cancel.isPending}
    error={schedulingError(cancel.error, "That did not work. Please try again.")} onClose={onClose}
    onConfirm={() => cancel.mutate({ scheduledId: item.id }, { onSuccess: onDone })} />;
}

export function ScheduledList() {
  const list = useScheduledList();
  const { say, notice } = useListNotice();
  const timeZone = viewerTimeZone();
  const items: Item[] = list.data ?? [];
  const failed = items.filter((item) => item.status === "FAILED");
  const pending = items.filter((item) => item.status === "PENDING");
  return <div className="w-full min-w-0 pb-12">
    <ScheduledHeader current="messages" description="Messages you scheduled with Send later, in every workspace. Only you can see them. Each is posted as you at its time." />
    <div className="mt-8 space-y-10">
      {list.isLoading ? <LoadingState label="Loading scheduled messages..." /> : null}
      {list.error && !list.data ? <ErrorState title="Could not load scheduled messages" onRetry={() => void list.refetch()} retrying={list.isFetching} /> : null}
      {list.data && !items.length ? <div>
        <h2 className="type-section-title m-0">Nothing scheduled</h2>
        <p className="m-0 mt-2 max-w-[60ch] text-text-secondary">{EMPTY_COPY.scheduled}</p>
      </div> : null}
      {failed.length ? <section aria-labelledby="scheduled-failed-heading">
        <h2 id="scheduled-failed-heading" className="type-section-title m-0 mb-3">Not sent · {failed.length}</h2>
        <div className="canopy-rise"><ScheduledTable label="Messages not sent" items={failed} failed timeZone={timeZone} say={say} /></div>
      </section> : null}
      {pending.length ? <section aria-labelledby="scheduled-pending-heading">
        <h2 id="scheduled-pending-heading" className="type-section-title m-0 mb-3">Scheduled · {pending.length}</h2>
        <div className="canopy-rise"><ScheduledTable label="Scheduled messages" items={pending} failed={false} timeZone={timeZone} say={say} /></div>
      </section> : null}
    </div>
    {notice}
  </div>;
}
