// Calendar days for revisit and outcome review dates (signature depth FRD,
// F7, FR-22, FR-26). The server stores a chosen day at 00:00 UTC, so days are
// read and shown in UTC; the inputs use the member's own calendar.

const pad = (value: number) => String(value).padStart(2, "0");

// A local calendar day as an <input type="date"> value, "2027-03-31".
export function dayInput(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// The earliest day a member can choose: tomorrow.
export function tomorrowInput(now = new Date()): string {
  return dayInput(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
}

// Quick picks: 1, 3, 6 and 12 months from today. A month without that day
// ends on its last day (31 January + 1 month is 28 or 29 February).
export const REVISIT_QUICK_PICKS = [1, 3, 6, 12] as const;

export function monthsFromNowInput(months: number, now = new Date()): string {
  const target = new Date(now.getFullYear(), now.getMonth() + months, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(now.getDate(), lastDay));
  return dayInput(target);
}

// A stored day (Date or ISO string at 00:00 UTC) as its input value.
export function storedDayInput(value: Date | string | null | undefined): string {
  if (!value) return "";
  return new Date(value).toISOString().slice(0, 10);
}

export function formatDay(value: Date | string): string {
  return new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(value));
}

// Due means today or earlier (FRD, "Due").
export function isDue(value: Date | string, now = new Date()): boolean {
  return storedDayInput(value) <= dayInput(now);
}

export function revisitLabel(value: Date | string | null | undefined, now = new Date()): string {
  if (!value) return "No revisit date";
  return isDue(value, now) ? `Revisit overdue since ${formatDay(value)}` : `Revisit on ${formatDay(value)}`;
}

export function outcomeReviewLabel(value: Date | string | null | undefined, status: "PROPOSED" | "DECIDED" | "SUPERSEDED", now = new Date()): string {
  if (!value) return status === "PROPOSED" ? "90 days after it is finalized" : "No outcome review";
  if (status === "DECIDED" && isDue(value, now)) return `Outcome review due since ${formatDay(value)}`;
  return `Outcome review on ${formatDay(value)}`;
}
