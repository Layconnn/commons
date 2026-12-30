// Wall time in a time zone ↔ UTC, with Intl only (real time TDD, "Shared
// server modules"). Used by status expiry, do not disturb, send later,
// reminders and /remind (rows 5, 7 and 8).

export type WallTime = { year: number; month: number; day: number; hour: number; minute: number };

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let cached = formatters.get(timeZone);
  if (!cached) {
    cached = new Intl.DateTimeFormat("en-US", {
      timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short",
    });
    formatters.set(timeZone, cached);
  }
  return cached;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// The wall clock in timeZone at this instant, with its weekday (0 = Sunday).
export function toWallTime(date: Date, timeZone: string): WallTime & { weekday: number; second: number } {
  const parts = Object.fromEntries(formatter(timeZone).formatToParts(date).map((part) => [part.type, part.value]));
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: WEEKDAYS.indexOf(String(parts.weekday)),
  };
}

// Milliseconds the zone is ahead of UTC at this instant.
export function zoneOffsetMs(date: Date, timeZone: string): number {
  const wall = toWallTime(date, timeZone);
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

const sameWall = (a: WallTime, b: WallTime) => a.year === b.year && a.month === b.month && a.day === b.day && a.hour === b.hour && a.minute === b.minute;

// The instant a wall time happens in timeZone. A time that happens twice
// (clocks going back) is its first occurrence; a time that never happens
// (clocks going forward) moves forward by the gap, so 02:30 becomes 03:30.
export function fromWallTime(wall: WallTime, timeZone: string): Date {
  const guess = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  const day = 24 * 60 * 60 * 1000;
  const candidates = [...new Set([guess - zoneOffsetMs(new Date(guess - day), timeZone), guess - zoneOffsetMs(new Date(guess + day), timeZone)])];
  const matching = candidates.filter((time) => sameWall(toWallTime(new Date(time), timeZone), wall));
  return new Date(matching.length ? Math.min(...matching) : Math.max(...candidates));
}

// A calendar day moved by some days, through UTC so months and years roll over.
export function addDays(wall: Pick<WallTime, "year" | "month" | "day">, days: number) {
  const date = new Date(Date.UTC(wall.year, wall.month - 1, wall.day + days));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

export function inMinutes(now: Date, minutes: number): Date {
  return new Date(now.getTime() + minutes * 60_000);
}

// Today at a time, or tomorrow if that has passed (or is now).
export function nextAt(now: Date, timeZone: string, hour: number, minute = 0): Date {
  const today = toWallTime(now, timeZone);
  const candidate = fromWallTime({ ...today, hour, minute }, timeZone);
  return candidate.getTime() > now.getTime() ? candidate : fromWallTime({ ...addDays(today, 1), hour, minute }, timeZone);
}

// "Tomorrow at 09:00" (F11, F12).
export function tomorrowAt(now: Date, timeZone: string, hour = 9, minute = 0): Date {
  return fromWallTime({ ...addDays(toWallTime(now, timeZone), 1), hour, minute }, timeZone);
}

// The next given weekday (0 = Sunday) after today, at a time: "next Monday at 09:00".
export function nextWeekdayAt(now: Date, timeZone: string, weekday: number, hour = 9, minute = 0): Date {
  const today = toWallTime(now, timeZone);
  const ahead = ((weekday - today.weekday + 7) % 7) || 7;
  return fromWallTime({ ...addDays(today, ahead), hour, minute }, timeZone);
}

export function nextMondayAt(now: Date, timeZone: string, hour = 9, minute = 0): Date {
  return nextWeekdayAt(now, timeZone, 1, hour, minute);
}

// The end of today (the next midnight) and of this week (next Monday 00:00),
// for status expiry "Today" and "This week" (F8).
export function endOfToday(now: Date, timeZone: string): Date {
  return fromWallTime({ ...addDays(toWallTime(now, timeZone), 1), hour: 0, minute: 0 }, timeZone);
}

export function endOfWeek(now: Date, timeZone: string): Date {
  return nextWeekdayAt(now, timeZone, 1, 0, 0);
}

// Minutes after midnight in timeZone, for quiet hours (FR-61).
export function minuteOfDay(date: Date, timeZone: string): number {
  const wall = toWallTime(date, timeZone);
  return wall.hour * 60 + wall.minute;
}

// Whether a minute of the day falls in a window that may cross midnight.
export function inQuietHours(minute: number, start: number, end: number): boolean {
  if (start === end) return false;
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}
