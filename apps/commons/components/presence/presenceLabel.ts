import type { MemberStatus, PresenceStateValue } from "@repo/validators/presence";

// Presence copy (real time FRD, F8, F9 and States and copy; FR-34): what a
// dot says, what the status reads, and the typing line.

export type ShownStatus = Pick<MemberStatus, "statusEmoji" | "statusText" | "statusExpiresAt" | "dndUntil" | "setAway">;

const toDate = (value: Date | string | null | undefined) => (value ? new Date(value) : null);

// A status or do not disturb that has not ended yet (the server filters too;
// this keeps a screen correct between refetches).
export function liveStatusText(status: ShownStatus | null | undefined, now: number): string | null {
  if (!status?.statusText) return null;
  const expires = toDate(status.statusExpiresAt);
  if (expires && expires.getTime() <= now) return null;
  return status.statusEmoji ? `${status.statusEmoji} ${status.statusText}` : status.statusText;
}

export function liveDndUntil(status: ShownStatus | null | undefined, now: number): Date | null {
  const until = toDate(status?.dndUntil);
  return until && until.getTime() > now ? until : null;
}

// "14:00" today, "Fri 14:00" within a week, "3 Jan 14:00" further out.
export function shortTime(date: Date, now: number, locale?: string): string {
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(date);
  const sameDay = new Date(now).toDateString() === date.toDateString();
  if (sameDay) return time;
  const withinWeek = date.getTime() - now < 6 * 24 * 60 * 60 * 1000;
  const day = new Intl.DateTimeFormat(locale, withinWeek ? { weekday: "short" } : { day: "numeric", month: "short" }).format(date);
  return `${day} ${time}`;
}

export const STATE_LABELS: Record<PresenceStateValue, string> = {
  active: "Active",
  away: "Away",
  dnd: "Do not disturb",
};

// "Active", "Away", "Do not disturb until 14:00".
export function stateLabel(state: PresenceStateValue, dndUntil: Date | null, now: number, locale?: string): string {
  if (state === "dnd" && dndUntil) return `${STATE_LABELS.dnd} until ${shortTime(dndUntil, now, locale)}`;
  return STATE_LABELS[state];
}

// The dot's accessible name and tooltip (FR-34): "Ada, Active" and, with a
// status, "Ada, Away, 🌴 On holiday".
export function presenceName(name: string, state: PresenceStateValue, status: ShownStatus | null | undefined, now: number, locale?: string): string {
  const parts = [name, stateLabel(state, liveDndUntil(status, now), now, locale)];
  const text = liveStatusText(status, now);
  if (text) parts.push(text);
  return parts.join(", ");
}

// F9: "Ada is typing…", "Ada and Sam are typing…", "Several people are typing…".
export function typingLine(names: string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  return "Several people are typing…";
}

// The earliest moment after now when something shown here ends, so a screen
// can re-render then without a refetch (FR-31, FR-32).
export function nextExpiry(statuses: Array<ShownStatus | null | undefined>, now: number): number | null {
  let next: number | null = null;
  for (const status of statuses) {
    for (const value of [status?.statusExpiresAt, status?.dndUntil]) {
      const at = toDate(value)?.getTime();
      if (at !== undefined && at > now && (next === null || at < next)) next = at;
    }
  }
  return next;
}
