import { REMINDER_MIN_AHEAD_MS, SCHEDULE_MAX_AHEAD_MS, SCHEDULE_MIN_AHEAD_MS } from "@repo/validators/scheduling";

import { fromWallTime, inMinutes, nextMondayAt, toWallTime, tomorrowAt } from "@/lib/realtime/zoned";

// Times for send later, reminders and snooze (real time FRD, F11, F12), in
// the viewer's own time zone.

export type TimePreset = { id: string; label: string; at: Date };

export function viewerTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

// F11: in 30 minutes, tomorrow at 09:00, next Monday at 09:00 (and Custom).
export function sendLaterPresets(now: Date, timeZone: string): TimePreset[] {
  return [
    { id: "30m", label: "In 30 minutes", at: inMinutes(now, 30) },
    { id: "tomorrow", label: "Tomorrow at 09:00", at: tomorrowAt(now, timeZone) },
    { id: "monday", label: "Next Monday at 09:00", at: nextMondayAt(now, timeZone) },
  ];
}

// F12: in 20 minutes, 1 hour, 3 hours, tomorrow at 09:00, next week.
export function reminderPresets(now: Date, timeZone: string): TimePreset[] {
  return [
    { id: "20m", label: "In 20 minutes", at: inMinutes(now, 20) },
    { id: "1h", label: "In 1 hour", at: inMinutes(now, 60) },
    { id: "3h", label: "In 3 hours", at: inMinutes(now, 180) },
    { id: "tomorrow", label: "Tomorrow at 09:00", at: tomorrowAt(now, timeZone) },
    { id: "week", label: "Next week (Monday 09:00)", at: nextMondayAt(now, timeZone) },
  ];
}

// F12, step 3: Snooze for 20 minutes, 1 hour, or until tomorrow.
export function snoozePresets(now: Date, timeZone: string): TimePreset[] {
  return [
    { id: "20m", label: "20 minutes", at: inMinutes(now, 20) },
    { id: "1h", label: "1 hour", at: inMinutes(now, 60) },
    { id: "tomorrow", label: "Tomorrow at 09:00", at: tomorrowAt(now, timeZone) },
  ];
}

const pad = (value: number) => String(value).padStart(2, "0");

// A datetime-local value ("2027-01-04T09:00") for an instant in a zone.
export function toLocalInput(date: Date, timeZone: string): string {
  const wall = toWallTime(date, timeZone);
  return `${wall.year}-${pad(wall.month)}-${pad(wall.day)}T${pad(wall.hour)}:${pad(wall.minute)}`;
}

// The instant a datetime-local value means in a zone, or null when malformed.
export function fromLocalInput(value: string, timeZone: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute] = match.map(Number) as [number, number, number, number, number, number];
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  return fromWallTime({ year, month, day, hour, minute }, timeZone);
}

export type TimeBounds = { minAheadMs: number; maxAheadMs: number };
export const SEND_LATER_BOUNDS: TimeBounds = { minAheadMs: SCHEDULE_MIN_AHEAD_MS, maxAheadMs: SCHEDULE_MAX_AHEAD_MS };
export const REMINDER_BOUNDS: TimeBounds = { minAheadMs: REMINDER_MIN_AHEAD_MS, maxAheadMs: SCHEDULE_MAX_AHEAD_MS };

// Why a custom time cannot be used, or null.
export function timeProblem(at: Date | null, now: Date, bounds: TimeBounds): string | null {
  if (!at || Number.isNaN(at.getTime())) return "Pick a date and time.";
  const ahead = at.getTime() - now.getTime();
  if (ahead < bounds.minAheadMs) return bounds.minAheadMs >= 120_000 ? "Pick a time at least 2 minutes from now." : "Pick a time at least a minute from now.";
  if (ahead > bounds.maxAheadMs) return "Pick a time within a year.";
  return null;
}

const DAY_MS = 86_400_000;

// "14:30" today, "Tomorrow 09:00", "Fri 09:00" within a week, otherwise
// "Fri 9 Jan, 09:00" (with the year when it is not this year).
export function formatWhen(date: Date | string, timeZone: string, now = new Date()): string {
  const at = new Date(date);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  const day = (value: Date) => { const wall = toWallTime(value, timeZone); return Date.UTC(wall.year, wall.month - 1, wall.day); };
  const days = Math.round((day(at) - day(now)) / DAY_MS);
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Tomorrow ${time}`;
  if (days === -1) return `Yesterday ${time}`;
  if (days > 1 && days < 7) return `${new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short" }).format(at)} ${time}`;
  const sameYear = toWallTime(at, timeZone).year === toWallTime(now, timeZone).year;
  // Built from parts, so the result does not depend on the ICU version's punctuation.
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short", year: "numeric" }).formatToParts(at).map((part) => [part.type, part.value]));
  return `${parts.weekday} ${parts.day} ${parts.month}${sameYear ? "" : ` ${parts.year}`}, ${time}`;
}

// The full date for a tooltip and the time element's label.
export function formatFull(date: Date | string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, dateStyle: "full", timeStyle: "short" }).format(new Date(date));
}
