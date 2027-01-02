import { addDays, fromWallTime, toWallTime } from "../../lib/realtime/zoned";

// Cycle windows (work TDD, Cycles; FRD FR-38, FR-39): when cycles start and
// end in the workspace's cycle time zone. Pure, with Intl only (through
// lib/realtime/zoned.ts), so DST changes move the UTC instant and never the
// wall clock: a cycle always starts at 00:00 on its start day.

export type CycleConfig = {
  // 1 to 4.
  weeks: number;
  // ISO weekday: 1 is Monday, 7 is Sunday.
  startDay: number;
  timeZone: string;
};

export type CycleWindow = { startsAt: Date; endsAt: Date };

type CalendarDay = { year: number; month: number; day: number };

const DAY_MS = 24 * 60 * 60 * 1000;

export function calendarDay(date: Date, timeZone: string): CalendarDay {
  const wall = toWallTime(date, timeZone);
  return { year: wall.year, month: wall.month, day: wall.day };
}

const utcDay = (day: CalendarDay) => Date.UTC(day.year, day.month - 1, day.day);

export function isoWeekday(day: CalendarDay): number {
  const weekday = new Date(utcDay(day)).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

const daysBetween = (from: CalendarDay, to: CalendarDay) => Math.round((utcDay(to) - utcDay(from)) / DAY_MS);

// 00:00 of a calendar day in the zone.
export function midnight(day: CalendarDay, timeZone: string): Date {
  return fromWallTime({ ...day, hour: 0, minute: 0 }, timeZone);
}

// A snapshot's day (FR-42): 00:00 UTC of the zone's calendar day.
export function zoneDay(date: Date, timeZone: string): Date {
  return new Date(utcDay(calendarDay(date, timeZone)));
}

// 00:00 on the most recent start day, today included (FR-38).
export function mostRecentStart(date: Date, config: CycleConfig): Date {
  const today = calendarDay(date, config.timeZone);
  const back = (isoWeekday(today) - config.startDay + 7) % 7;
  return midnight(addDays(today, -back), config.timeZone);
}

// Where a cycle that begins at `start` ends (exclusive): `weeks` weeks later
// at 00:00, on the start day. A cycle that begins on another weekday (the
// start day or zone changed, or cycles were turned back on mid-week) ends on
// the start day before that, but never lasts less than a week.
export function cycleEnd(start: Date, config: CycleConfig): Date {
  const first = calendarDay(start, config.timeZone);
  const target = addDays(first, config.weeks * 7);
  const back = (isoWeekday(target) - config.startDay + 7) % 7;
  let end = addDays(target, -back);
  if (daysBetween(first, end) < 7) end = addDays(end, 7);
  return midnight(end, config.timeZone);
}

// `count` back-to-back windows, the first beginning at `start`.
export function windowsFrom(start: Date, config: CycleConfig, count: number): CycleWindow[] {
  const windows: CycleWindow[] = [];
  let startsAt = start;
  for (let index = 0; index < count; index += 1) {
    const endsAt = cycleEnd(startsAt, config);
    windows.push({ startsAt, endsAt });
    startsAt = endsAt;
  }
  return windows;
}

// The current window (beginning on the most recent start day) and the
// `count - 1` after it (FR-38: turning on creates three).
export function cycleWindows(config: CycleConfig, from: Date, count: number): CycleWindow[] {
  return windowsFrom(mostRecentStart(from, config), config, count);
}

export type CycleTiming = { startsAt: Date; endsAt: Date; completedAt: Date | null };

export function cycleState(cycle: CycleTiming, now: Date): "upcoming" | "current" | "completed" {
  if (cycle.completedAt) return "completed";
  return cycle.startsAt.getTime() > now.getTime() ? "upcoming" : "current";
}

// Whole days left in a running cycle, rounded up ("6 days left").
export function daysLeft(cycle: CycleTiming, now: Date): number | null {
  if (cycleState(cycle, now) !== "current") return null;
  return Math.max(0, Math.ceil((cycle.endsAt.getTime() - now.getTime()) / DAY_MS));
}

// Median of a list, or null when it is empty.
export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

// Days between two instants, to one decimal (lead times, FR-44).
export function daysApart(from: Date, to: Date): number {
  return Math.round(((to.getTime() - from.getTime()) / DAY_MS) * 10) / 10;
}

export function percent(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 100) : null;
}
