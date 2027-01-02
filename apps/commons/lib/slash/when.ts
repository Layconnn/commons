import { addDays, fromWallTime, inMinutes, nextAt, nextMondayAt, toWallTime, type WallTime } from "@/lib/realtime/zoned";

// The time grammar of /remind and /dnd (real time FRD, FR-51, FR-54), in the
// member's own time zone. Small and predictable on purpose (TDD, "chrono-node
// for /remind times"): anything it does not read returns null, and the
// command opens the picker with the text kept.
//
// Understood:
//   in 20 minutes · in 2 hours · in 3 days · in 1 week · in an hour · in 5m
//   tomorrow · today at 5pm · friday · on fri · next monday · next week
//   at 9 · at 9:30 · at 14:00 · 9am · 3:15pm · noon · midnight
//   2027-01-04 · 2027-01-04 at 14:00 · 2027-01-04T14:00
//   combined, either order: "Friday at 3pm", "at 3pm Friday", "tomorrow 9am"
// A time of day that has passed rolls forward to the next day; a date with
// no time means 09:00.

type Token = { lower: string; start: number; end: number };

export type WhenMatch = {
  at: Date;
  // Characters of the input the time used, so the rest is "what".
  length: number;
};

const DEFAULT_HOUR = 9;
const WEEKDAY_NAMES: Array<[string, string]> = [
  ["sunday", "sun"], ["monday", "mon"], ["tuesday", "tue"], ["wednesday", "wed"], ["thursday", "thu"], ["friday", "fri"], ["saturday", "sat"],
];
const UNIT_MINUTES: Array<[RegExp, number]> = [
  [/^(m|min|mins|minute|minutes)$/, 1],
  [/^(h|hr|hrs|hour|hours)$/, 60],
  [/^(d|day|days)$/, 24 * 60],
  [/^(w|wk|wks|week|weeks)$/, 7 * 24 * 60],
];

function tokenize(input: string): Token[] {
  return [...input.matchAll(/\S+/g)].map((match) => ({
    // Trailing commas and full stops do not change the meaning ("Friday, call Ada").
    lower: match[0].toLowerCase().replace(/[,.;]+$/, ""),
    start: match.index ?? 0,
    end: (match.index ?? 0) + match[0].length,
  }));
}

function unitMinutes(word: string): number | null {
  return UNIT_MINUTES.find(([pattern]) => pattern.test(word))?.[1] ?? null;
}

function weekdayOf(word: string): number | null {
  const index = WEEKDAY_NAMES.findIndex(([long, short]) => word === long || word === short || (word.length >= 3 && long.startsWith(word)));
  return index >= 0 ? index : null;
}

// A duration from tokens[i]: "20 minutes", "an hour", "5m", "1h30m". Returns
// minutes and how many tokens it used.
export function readDuration(tokens: Array<{ lower: string }>, i: number): { minutes: number; used: number } | null {
  const first = tokens[i]?.lower;
  if (!first) return null;
  // "5m", "2h", "1h30m", "90min".
  const compact = /^(?:(\d{1,4})(?:h|hr|hrs))?(?:(\d{1,4})(?:m|min|mins))?$/.exec(first);
  if (compact && (compact[1] || compact[2])) {
    const minutes = Number(compact[1] ?? 0) * 60 + Number(compact[2] ?? 0);
    return minutes > 0 ? { minutes, used: 1 } : null;
  }
  const single = /^(\d{1,4})(d|w)$/.exec(first);
  if (single) return { minutes: Number(single[1]) * unitMinutes(single[2]!)!, used: 1 };
  const amount = /^\d{1,4}$/.test(first) ? Number(first) : first === "a" || first === "an" || first === "one" ? 1 : null;
  const unit = tokens[i + 1] ? unitMinutes(tokens[i + 1]!.lower) : null;
  if (amount === null || unit === null || amount <= 0) return null;
  return { minutes: amount * unit, used: 2 };
}

type Clock = { hour: number; minute: number };

// A time of day from tokens[i]: "9", "9:30", "14:00", "9am", "3:15 pm",
// "noon". A bare number counts only after "at" (or "until"), so "/remind me
// tomorrow 3 slides" does not read 3 as a time.
function readClock(tokens: Token[], i: number, allowBare: boolean): { clock: Clock; used: number } | null {
  const word = tokens[i]?.lower;
  if (!word) return null;
  if (word === "noon" || word === "midday") return { clock: { hour: 12, minute: 0 }, used: 1 };
  if (word === "midnight") return { clock: { hour: 0, minute: 0 }, used: 1 };
  const match = /^(\d{1,2})(?::(\d{2}))?(am|pm|a\.m\.?|p\.m\.?)?$/.exec(word);
  if (!match) return null;
  let suffix = match[3]?.replace(/\./g, "") ?? null;
  let used = 1;
  // "3 pm", "9:30 am": the suffix as its own word.
  const next = tokens[i + 1]?.lower.replace(/\./g, "");
  if (!suffix && (next === "am" || next === "pm")) { suffix = next; used = 2; }
  if (!suffix && !match[2] && !allowBare) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  if (minute > 59) return null;
  if (suffix) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (suffix === "pm" ? 12 : 0);
  } else if (hour > 23) {
    return null;
  }
  return { clock: { hour, minute }, used };
}

// ["at"] clock.
function readAtClock(tokens: Token[], i: number): { clock: Clock; used: number } | null {
  if (tokens[i]?.lower === "at") {
    const clock = readClock(tokens, i + 1, true);
    return clock ? { clock: clock.clock, used: clock.used + 1 } : null;
  }
  return readClock(tokens, i, false);
}

type Day =
  | { kind: "today" }
  | { kind: "tomorrow" }
  | { kind: "weekday"; weekday: number; next: boolean }
  | { kind: "nextWeek" }
  | { kind: "date"; date: Pick<WallTime, "year" | "month" | "day">; clock: Clock | null };

function validDate(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

// A day from tokens[i]: "today", "tomorrow", "[on] friday", "next friday",
// "next week", "2027-01-04" or "2027-01-04T14:00".
function readDay(tokens: Token[], i: number): { day: Day; used: number } | null {
  const word = tokens[i]?.lower;
  if (!word) return null;
  if (word === "today") return { day: { kind: "today" }, used: 1 };
  if (word === "tomorrow" || word === "tmrw" || word === "tmr") return { day: { kind: "tomorrow" }, used: 1 };
  if (word === "next") {
    const following = tokens[i + 1]?.lower;
    if (following === "week") return { day: { kind: "nextWeek" }, used: 2 };
    const weekday = following ? weekdayOf(following) : null;
    return weekday === null ? null : { day: { kind: "weekday", weekday, next: true }, used: 2 };
  }
  if (word === "on") {
    const inner = readDay(tokens, i + 1);
    return inner && inner.day.kind !== "nextWeek" ? { day: inner.day, used: inner.used + 1 } : null;
  }
  const weekday = weekdayOf(word);
  if (weekday !== null) return { day: { kind: "weekday", weekday, next: false }, used: 1 };
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:t(\d{2}):(\d{2}))?$/.exec(word);
  if (iso) {
    const [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    if (!validDate(year, month, day)) return null;
    const clock = iso[4] !== undefined ? { hour: Number(iso[4]), minute: Number(iso[5]) } : null;
    if (clock && (clock.hour > 23 || clock.minute > 59)) return null;
    return { day: { kind: "date", date: { year, month, day }, clock }, used: 1 };
  }
  return null;
}

// The instant a day and an optional time of day mean.
function resolve(day: Day | null, clock: Clock | null, now: Date, timeZone: string): Date | null {
  const today = toWallTime(now, timeZone);
  if (!day) return clock ? nextAt(now, timeZone, clock.hour, clock.minute) : null;
  const at = (date: Pick<WallTime, "year" | "month" | "day">, time: Clock | null) => fromWallTime({ ...date, hour: time?.hour ?? DEFAULT_HOUR, minute: time?.minute ?? 0 }, timeZone);
  switch (day.kind) {
    case "today":
      // "today" needs a time; a time already past today stays unclear.
      return clock ? at(today, clock) : null;
    case "tomorrow":
      return at(addDays(today, 1), clock);
    case "nextWeek":
      return nextMondayAt(now, timeZone, clock?.hour ?? DEFAULT_HOUR, clock?.minute ?? 0);
    case "weekday": {
      // Today's weekday means today only with a time still ahead ("friday at
      // 5pm" on a Friday morning); otherwise the next one.
      const ahead = (day.weekday - today.weekday + 7) % 7;
      if (ahead === 0 && !day.next && clock) {
        const later = at(today, clock);
        if (later.getTime() > now.getTime()) return later;
      }
      return at(addDays(today, ahead || 7), clock);
    }
    case "date":
      if (day.clock && clock) return null;
      return at(day.date, day.clock ?? clock);
  }
}

// Reads a time at the start of `input`, taking the longest reading. Returns
// null when the start is not a time, or the time is not in the future.
export function parseWhen(input: string, now: Date, timeZone: string): WhenMatch | null {
  const tokens = tokenize(input);
  if (!tokens.length) return null;
  const done = (at: Date | null, used: number): WhenMatch | null => {
    if (!at || Number.isNaN(at.getTime()) || at.getTime() <= now.getTime()) return null;
    return { at, length: tokens[used - 1]!.end };
  };

  // "in 20 minutes", "in an hour", "in 5m".
  if (tokens[0]!.lower === "in") {
    const duration = readDuration(tokens, 1);
    return duration ? done(inMinutes(now, duration.minutes), 1 + duration.used) : null;
  }

  // Day then time ("friday at 3pm"), or time then day ("3pm friday").
  const day = readDay(tokens, 0);
  if (day) {
    const clock = readAtClock(tokens, day.used);
    return done(resolve(day.day, clock?.clock ?? null, now, timeZone), day.used + (clock?.used ?? 0));
  }
  const clock = readAtClock(tokens, 0);
  if (clock) {
    const after = readDay(tokens, clock.used);
    return done(resolve(after?.day ?? null, clock.clock, now, timeZone), clock.used + (after?.used ?? 0));
  }
  return null;
}

// /dnd <duration> (FR-54): "1h", "30m", "2 hours", "for 45 minutes",
// "until 9", "until 5pm", "until tomorrow". The whole text must be read.
export function parseDndUntil(input: string, now: Date, timeZone: string): Date | null {
  const tokens = tokenize(input);
  if (!tokens.length) return null;
  let start = 0;
  if (tokens[0]!.lower === "for") start = 1;
  if (tokens[0]!.lower === "until" || tokens[0]!.lower === "till") {
    const rest = input.slice(tokens[1]?.start ?? input.length);
    // "until 9": a bare hour means a time here.
    const bare = tokenize(rest);
    const clock = readClock(bare, 0, true);
    if (clock && clock.used === bare.length) return nextAt(now, timeZone, clock.clock.hour, clock.clock.minute);
    const when = parseWhen(rest, now, timeZone);
    return when && when.length === rest.trimEnd().length ? when.at : null;
  }
  const duration = readDuration(tokens, start);
  if (!duration || start + duration.used !== tokens.length) return null;
  return inMinutes(now, duration.minutes);
}
