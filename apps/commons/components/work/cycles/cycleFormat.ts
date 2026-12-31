// How cycles read (work FRD, F10.2, F10.3): "Cycle 7 · 5 to 18 Jan · 6 days
// left". Dates are shown in the workspace's cycle time zone; a cycle's last
// day is the day before its (exclusive) end.

const DAY_MS = 24 * 60 * 60 * 1000;

export const WEEKDAY_LABELS: Record<number, string> = {
  1: "Monday", 2: "Tuesday", 3: "Wednesday", 4: "Thursday", 5: "Friday", 6: "Saturday", 7: "Sunday",
};

function parts(date: Date, timeZone: string) {
  const formatted = new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", year: "numeric" }).formatToParts(date);
  const get = (type: string) => formatted.find((part) => part.type === type)?.value ?? "";
  return { day: get("day"), month: get("month"), year: get("year") };
}

function safeZone(timeZone: string | null | undefined): string {
  if (!timeZone) return "UTC";
  try {
    new Intl.DateTimeFormat("en", { timeZone });
    return timeZone;
  } catch {
    return "UTC";
  }
}

// "5 to 18 Jan", "29 Dec to 11 Jan" (same year as today), with years when
// the cycle is not in the current year or spans two.
export function cycleDates(startsAt: Date | string, endsAt: Date | string, timeZone?: string | null, now: Date = new Date()): string {
  const zone = safeZone(timeZone);
  const first = parts(new Date(startsAt), zone);
  const last = parts(new Date(new Date(endsAt).getTime() - 1), zone);
  const thisYear = parts(now, zone).year;
  const years = first.year !== last.year || first.year !== thisYear;
  if (years && first.year !== last.year) return `${first.day} ${first.month} ${first.year} to ${last.day} ${last.month} ${last.year}`;
  const tail = years ? ` ${last.year}` : "";
  if (first.month === last.month) return `${first.day} to ${last.day} ${last.month}${tail}`;
  return `${first.day} ${first.month} to ${last.day} ${last.month}${tail}`;
}

export function daysLeftLabel(days: number | null): string | null {
  if (days === null) return null;
  if (days <= 1) return "Last day";
  return `${days} days left`;
}

// "Starts in 3 days" for an upcoming cycle.
export function startsInLabel(startsAt: Date | string, now: Date = new Date()): string {
  const days = Math.ceil((new Date(startsAt).getTime() - now.getTime()) / DAY_MS);
  if (days <= 1) return "Starts tomorrow";
  return `Starts in ${days} days`;
}

export function lengthLabel(weeks: number): string {
  return weeks === 1 ? "1 week" : `${weeks} weeks`;
}

export function percentLabel(value: number | null): string {
  return value === null ? "–" : `${value}%`;
}

export function leadLabel(days: number | null): string {
  if (days === null) return "Not enough data";
  return days === 1 ? "1 day" : `${days} days`;
}

// "Cycle 7".
export const cycleName = (number: number) => `Cycle ${number}`;
