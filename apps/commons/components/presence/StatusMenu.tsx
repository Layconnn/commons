"use client";

import { BellOff, ChevronDown, Smile } from "lucide-react";
import { useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { STATUS_CLEAR_AFTER, STATUS_CLEAR_LABELS, STATUS_TEXT_MAX, type MemberStatus, type StatusClearAfter } from "@repo/validators/presence";

import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { menuItemClasses, overlayLabelClasses } from "@/components/ui/overlay";
import { tomorrowAt } from "@/lib/realtime/zoned";
import { trpc } from "@/lib/trpc/api-client";

import { liveDndUntil, liveStatusText, shortTime } from "./presenceLabel";
import { useNowUntil } from "./PresenceProvider";

// The account menu's status, do not disturb and "Set yourself as away"
// (real time FRD, F8; FR-30 to FR-32). Everything here changes only the
// signed-in member and shows in other tabs and to others through
// presence.changed. Dialogs open over the page (portalled), since the menu
// closes when focus leaves it.
export type StatusMenuProps = {
  onDone?: () => void;
};

const fieldClasses = "w-full rounded-[10px] border border-control-border bg-surface px-3 py-2 text-sm text-text-primary !outline-none focus-visible:border-focus-ring focus-visible:ring-2 focus-visible:ring-focus-ring/25";

export const EMOJI_PICKS = ["💬", "📅", "🎧", "🤒", "🌴", "🏠", "🚗", "🍽️"] as const;

// Common statuses, one tap away (as in Slack).
export const STATUS_PRESETS: Array<{ emoji: string; text: string; clearAfter: StatusClearAfter }> = [
  { emoji: "📅", text: "In a meeting", clearAfter: "1h" },
  { emoji: "🚗", text: "Commuting", clearAfter: "30m" },
  { emoji: "🎧", text: "Focusing", clearAfter: "4h" },
  { emoji: "🤒", text: "Out sick", clearAfter: "today" },
  { emoji: "🌴", text: "On holiday", clearAfter: "never" },
];

// Do not disturb choices (F8).
export const DND_CHOICES = [
  { label: "30 minutes", minutes: 30 },
  { label: "1 hour", minutes: 60 },
  { label: "2 hours", minutes: 120 },
] as const;

function localTimeZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; }
}

// datetime-local wants "YYYY-MM-DDTHH:mm" in local time.
function toLocalInput(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function errorText(error: { message: string; data?: { code?: string } | null } | null | undefined): string | null {
  if (!error) return null;
  if (error.data?.code === "BAD_REQUEST" || error.data?.code === "TOO_MANY_REQUESTS") return error.message;
  return "Could not save. Try again.";
}

export function StatusMenu({ onDone }: StatusMenuProps) {
  const utils = trpc.useUtils();
  const mine = trpc.presence.mine.useQuery(undefined, { retry: false, staleTime: 30_000 });
  const [dialog, setDialog] = useState<null | "status" | "dnd">(null);
  const [dndOpen, setDndOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const dndListId = useId();
  const status = mine.data ?? null;
  const now = useNowUntil([status]);

  const saved = (next: MemberStatus) => {
    utils.presence.mine.setData(undefined, next);
    void utils.presence.statuses.invalidate();
    void utils.presence.list.invalidate();
    onDone?.();
  };
  const setStatus = trpc.presence.setStatus.useMutation({ onSuccess: (next) => { saved(next); setDialog(null); } });
  const clearStatus = trpc.presence.clearStatus.useMutation({ onSuccess: saved });
  const setDnd = trpc.presence.setDnd.useMutation({ onSuccess: (next) => { saved(next); setDialog(null); setDndOpen(false); } });
  const setAway = trpc.presence.setAway.useMutation({ onSuccess: saved });

  // Focus goes back to the account menu's button when a dialog closes.
  const closeDialog = () => {
    setDialog(null);
    setStatus.reset();
    setDnd.reset();
    const summary = opener.current?.closest("details")?.querySelector("summary");
    requestAnimationFrame(() => summary?.focus());
  };
  const openDialog = (kind: "status" | "dnd", from: HTMLElement) => {
    opener.current = from;
    setDialog(kind);
  };

  if (!status) return null;
  const text = liveStatusText(status, now);
  const dndUntil = liveDndUntil(status, now);
  const expires = status.statusExpiresAt ? new Date(status.statusExpiresAt) : null;
  const inlineError = errorText(clearStatus.error ?? setAway.error ?? (dialog ? null : setDnd.error));

  return <section aria-label="Status and availability" className="border-b border-border-subtle px-0.5 py-2">
    <p className={`${overlayLabelClasses} px-2 pb-1`}>Status</p>
    {text ? <div className="flex min-h-9 items-center gap-2 rounded-lg px-2.5">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[0.8125rem] text-text-primary" title={text}>{text}</span>
        <span className="block text-xs text-text-muted">{expires ? `Clears ${shortTime(expires, now)}` : "Doesn't clear"}</span>
      </span>
      <button type="button" onClick={(event) => openDialog("status", event.currentTarget)} className="min-h-6 rounded-md px-1.5 text-xs font-medium text-brand-link hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring">Edit</button>
      <button type="button" onClick={() => clearStatus.mutate()} disabled={clearStatus.isPending} aria-label={`Clear status: ${text}`} className="min-h-6 rounded-md px-1.5 text-xs font-medium text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-55">Clear</button>
    </div>
      : <button type="button" onClick={(event) => openDialog("status", event.currentTarget)} className={menuItemClasses}><Smile size={16} aria-hidden="true" />Set a status</button>}

    {dndUntil ? <div className="flex min-h-9 items-center gap-2.5 rounded-lg px-2.5 text-[0.8125rem] text-text-primary">
      <BellOff size={16} aria-hidden="true" className="shrink-0 text-danger" />
      <span className="min-w-0 flex-1 truncate">Do not disturb until {shortTime(dndUntil, now)}</span>
      <button type="button" onClick={() => setDnd.mutate({ until: null })} disabled={setDnd.isPending} aria-label="End do not disturb" className="min-h-6 rounded-md px-1.5 text-xs font-medium text-brand-link hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-55">End</button>
    </div> : <>
      <button type="button" aria-expanded={dndOpen} aria-controls={dndListId} onClick={() => setDndOpen((open) => !open)} className={menuItemClasses}>
        <BellOff size={16} aria-hidden="true" />
        <span className="flex-1">Do not disturb</span>
        <ChevronDown size={14} aria-hidden="true" className={`transition-transform motion-reduce:transition-none ${dndOpen ? "rotate-180" : ""}`} />
      </button>
      {dndOpen ? <ul id={dndListId} aria-label="Do not disturb for" className="ml-7 border-l border-border-subtle pl-1.5">
        {DND_CHOICES.map((choice) => <li key={choice.minutes}>
          <button type="button" disabled={setDnd.isPending} onClick={() => setDnd.mutate({ until: new Date(Date.now() + choice.minutes * 60_000) })} className={`${menuItemClasses} min-h-8`}>{choice.label}</button>
        </li>)}
        <li><button type="button" disabled={setDnd.isPending} onClick={() => setDnd.mutate({ until: tomorrowAt(new Date(), localTimeZone()) })} className={`${menuItemClasses} min-h-8`}>Until tomorrow 09:00</button></li>
        <li><button type="button" onClick={(event) => openDialog("dnd", event.currentTarget)} className={`${menuItemClasses} min-h-8`}>Custom…</button></li>
      </ul> : null}
    </>}

    <label className={`${menuItemClasses} cursor-pointer`}>
      <input type="checkbox" role="switch" checked={status.setAway} disabled={setAway.isPending} onChange={(event) => setAway.mutate({ away: event.target.checked })} className="peer sr-only" />
      <span className="flex-1">Set yourself as away</span>
      <span aria-hidden="true" className="relative h-5 w-8 shrink-0 rounded-full bg-control-border transition-colors peer-checked:bg-brand-action peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus-ring motion-reduce:transition-none after:absolute after:left-0.5 after:top-0.5 after:size-4 after:rounded-full after:bg-surface after:shadow-sm after:transition-transform peer-checked:after:translate-x-3" />
    </label>
    {inlineError ? <p role="alert" className="px-2.5 pt-1 text-xs text-danger">{inlineError}</p> : null}

    {dialog === "status" ? createPortal(<StatusDialog
      initial={text ? { emoji: status.statusEmoji ?? "", text: status.statusText ?? "" } : null}
      busy={setStatus.isPending}
      error={errorText(setStatus.error)}
      onClose={closeDialog}
      onSave={(input) => setStatus.mutate({ ...input, timeZone: localTimeZone() })}
    />, document.body) : null}
    {dialog === "dnd" ? createPortal(<DndDialog
      busy={setDnd.isPending}
      error={errorText(setDnd.error)}
      onClose={closeDialog}
      onSave={(until) => setDnd.mutate({ until })}
    />, document.body) : null}
  </section>;
}

function StatusDialog({ initial, busy, error, onClose, onSave }: {
  initial: { emoji: string; text: string } | null;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (input: { emoji?: string; text: string; clearAfter: StatusClearAfter }) => void;
}) {
  const id = useId();
  const [emoji, setEmoji] = useState(initial?.emoji ?? "");
  const [text, setText] = useState(initial?.text ?? "");
  const [clearAfter, setClearAfter] = useState<StatusClearAfter>("today");
  const [problem, setProblem] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) {
      setProblem("Write a status.");
      return;
    }
    setProblem(null);
    onSave({ emoji: emoji.trim() || undefined, text: trimmed, clearAfter });
  };
  const shown = problem ?? error;

  return <Modal title="Set a status" description="Shows next to your name in conversations and member lists." onClose={onClose} busy={busy} initialFocus={`[id="${id}-text"]`}>
    <form onSubmit={submit} noValidate className="space-y-5">
      <div className="flex items-end gap-2">
        <div className="w-20 shrink-0">
          <label htmlFor={`${id}-emoji`} className="text-sm font-medium text-text-primary">Emoji</label>
          <input id={`${id}-emoji`} value={emoji} maxLength={16} onChange={(event) => setEmoji(event.target.value)} placeholder="💬" className={`${fieldClasses} mt-1.5 text-center`} />
        </div>
        <div className="min-w-0 flex-1">
          <label htmlFor={`${id}-text`} className="text-sm font-medium text-text-primary">Status</label>
          <input id={`${id}-text`} value={text} maxLength={STATUS_TEXT_MAX} required aria-invalid={Boolean(problem)} aria-describedby={`${id}-count${shown ? ` ${id}-error` : ""}`} onChange={(event) => setText(event.target.value)} placeholder="What's your status?" className={`${fieldClasses} mt-1.5`} />
        </div>
      </div>
      <p id={`${id}-count`} className="-mt-3 text-right text-xs text-text-muted">{text.length}/{STATUS_TEXT_MAX}</p>
      <fieldset>
        <legend className="text-sm font-medium text-text-primary">Pick an emoji</legend>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {EMOJI_PICKS.map((pick) => <button key={pick} type="button" aria-pressed={emoji === pick} aria-label={`Use ${pick}`} onClick={() => setEmoji(pick)} className={`grid size-9 place-items-center rounded-lg border text-lg focus-visible:outline-2 focus-visible:outline-focus-ring ${emoji === pick ? "border-brand-action bg-surface-active" : "border-border-subtle hover:bg-surface-hover"}`}>{pick}</button>)}
        </div>
      </fieldset>
      <fieldset>
        <legend className="text-sm font-medium text-text-primary">Suggestions</legend>
        <ul className="mt-2 grid gap-1 sm:grid-cols-2">
          {STATUS_PRESETS.map((preset) => <li key={preset.text}>
            <button type="button" onClick={() => { setEmoji(preset.emoji); setText(preset.text); setClearAfter(preset.clearAfter); setProblem(null); }} className={`${menuItemClasses} border border-border-subtle`}>
              <span aria-hidden="true">{preset.emoji}</span>
              <span className="min-w-0 flex-1 truncate text-text-primary">{preset.text}</span>
              <span className="text-xs text-text-muted">{STATUS_CLEAR_LABELS[preset.clearAfter]}</span>
            </button>
          </li>)}
        </ul>
      </fieldset>
      <div>
        <label htmlFor={`${id}-clear`} className="text-sm font-medium text-text-primary">Clear after</label>
        <select id={`${id}-clear`} value={clearAfter} onChange={(event) => setClearAfter(event.target.value as StatusClearAfter)} className={`${fieldClasses} mt-1.5`}>
          {STATUS_CLEAR_AFTER.map((value) => <option key={value} value={value}>{STATUS_CLEAR_LABELS[value]}</option>)}
        </select>
      </div>
      {shown ? <p id={`${id}-error`} role="alert" className="text-sm text-danger">{shown}</p> : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy}>{busy ? "Saving…" : "Save status"}</Button>
      </div>
    </form>
  </Modal>;
}

function DndDialog({ busy, error, onClose, onSave }: { busy: boolean; error: string | null; onClose: () => void; onSave: (until: Date) => void }) {
  const id = useId();
  const [value, setValue] = useState(() => toLocalInput(new Date(Date.now() + 60 * 60_000)));
  const [problem, setProblem] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const until = value ? new Date(value) : null;
    if (!until || Number.isNaN(until.getTime()) || until.getTime() <= Date.now()) {
      setProblem("Choose a time in the future.");
      return;
    }
    setProblem(null);
    onSave(until);
  };
  const shown = problem ?? error;

  return <Modal title="Do not disturb" description="Notifications on your devices are held until then. Others see that you're not to be disturbed." onClose={onClose} busy={busy}>
    <form onSubmit={submit} noValidate className="space-y-5">
      <div>
        <label htmlFor={`${id}-until`} className="text-sm font-medium text-text-primary">Until</label>
        <input id={`${id}-until`} type="datetime-local" required min={toLocalInput(new Date())} value={value} aria-invalid={Boolean(problem)} aria-describedby={shown ? `${id}-error` : undefined} onChange={(event) => setValue(event.target.value)} className={`${fieldClasses} mt-1.5`} />
      </div>
      {shown ? <p id={`${id}-error`} role="alert" className="text-sm text-danger">{shown}</p> : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy}>{busy ? "Saving…" : "Turn on"}</Button>
      </div>
    </form>
  </Modal>;
}
