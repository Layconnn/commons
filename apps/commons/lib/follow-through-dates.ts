// Calendar days for revisits and outcome reviews (signature depth FRD, F7 to
// F9). The server stores a chosen day at 00:00 UTC; in the browser a day is a
// "yyyy-mm-dd" string in the member's own calendar.

const pad = (value: number) => String(value).padStart(2, "0");

export function dayString(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// Today in the browser's calendar.
export function localToday(now = new Date()): string {
  return dayString(now);
}

function fromDay(day: string): Date {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year!, month! - 1, date!);
}

export function addDays(day: string, days: number): string {
  const date = fromDay(day);
  date.setDate(date.getDate() + days);
  return dayString(date);
}

// Months later, kept inside the target month (31 January + 1 month is 28 or
// 29 February).
export function addMonths(day: string, months: number): string {
  const date = fromDay(day);
  const target = new Date(date.getFullYear(), date.getMonth() + months, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(date.getDate(), last));
  return dayString(target);
}

// The stored day of a date from the server (00:00 UTC of that day).
export function storedDay(value: Date | string): string {
  return new Date(value).toISOString().slice(0, 10);
}

// Due: today or earlier (FRD, Words used here).
export function isDue(value: Date | string | null | undefined, today = localToday()): boolean {
  return Boolean(value) && storedDay(value!) <= today;
}

export function formatDay(value: Date | string): string {
  return new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${storedDay(value)}T00:00:00.000Z`));
}

// Quick picks for the next date (F7): 1, 3, 6 and 12 months from today.
export const QUICK_MONTHS = [1, 3, 6, 12] as const;
