import { VERIFY_MAX_DAYS, type PageVerification } from "@repo/validators/page";

import { formatDay } from "./labels";

// Verified pages (knowledge FRD, FR-59 to FR-61). Pure, so the server and the
// browser agree. Days are stored at 00:00 UTC of the calendar day (as in H2):
// a page verified "until 3 Apr 2027" has verifiedUntil 2027-04-03T00:00Z and
// reads "Needs review" from 3 Apr in its owner's time zone.

export const DAY_MS = 24 * 60 * 60 * 1000;
// "Needs you" lists a page from this many days before it runs out (FR-60).
export const REVIEW_WINDOW_DAYS = 7;

// The calendar day in a time zone, at 00:00 UTC; UTC when the zone is unset or unknown.
export function dayIn(now: Date, timeZone: string | null | undefined): Date {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
      timeZone: timeZone || "UTC", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(now).map((part) => [part.type, part.value]));
    return new Date(`${parts.year}-${parts.month}-${parts.day}T00:00:00.000Z`);
  } catch {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }
}

export const dayKey = (day: Date) => day.toISOString().slice(0, 10);
export const addDaysTo = (day: Date, days: number) => new Date(day.getTime() + days * DAY_MS);

// Run out: the expiry day has come in the owner's zone (FR-60).
export function isVerificationExpired(verifiedUntil: Date, ownerTimeZone: string | null | undefined, now = new Date()): boolean {
  return verifiedUntil.getTime() <= dayIn(now, ownerTimeZone).getTime();
}

export type VerificationFields = {
  verifiedAt: Date | null;
  verifiedByLabel: string | null;
  verifiedUntil: Date | null;
  editorsSinceVerified: readonly string[];
};

// A page's verification as everyone sees it (FR-59 to FR-61).
export function verificationView(page: VerificationFields, ownerTimeZone: string | null | undefined, now = new Date()): PageVerification | null {
  if (!page.verifiedAt || !page.verifiedUntil) return null;
  return {
    verifiedAt: page.verifiedAt,
    verifiedByLabel: page.verifiedByLabel ?? "a former member",
    verifiedUntil: page.verifiedUntil,
    expired: isVerificationExpired(page.verifiedUntil, ownerTimeZone, now),
    editedSinceBy: new Set(page.editorsSinceVerified).size,
  };
}

// The earliest and latest calendar day anywhere on Earth right now (UTC-12
// and UTC+14), so a date the browser picked in its own calendar is judged
// fairly whatever zone the server or the member's settings say.
function earliestDay(now: Date) { return dayIn(now, "Etc/GMT+12"); }
function latestDay(now: Date) { return dayIn(now, "Etc/GMT-14"); }

export type VerifyPeriod = { days: number } | { until: string };

// When a verification chosen now runs out (FR-59): today in the verifier's
// zone plus a preset period, or a chosen day 1 to 730 days ahead. Returns
// null for a day outside that range.
export function verificationEnd(choice: VerifyPeriod, verifierTimeZone: string | null | undefined, now = new Date()): Date | null {
  if ("days" in choice) return addDaysTo(dayIn(now, verifierTimeZone), choice.days);
  const until = new Date(`${choice.until}T00:00:00.000Z`);
  if (Number.isNaN(until.getTime())) return null;
  if (until.getTime() <= earliestDay(now).getTime()) return null;
  if (until.getTime() > addDaysTo(latestDay(now), VERIFY_MAX_DAYS).getTime()) return null;
  return until;
}

// The review window (FR-60): from 7 days before the expiry day on.
export function inReviewWindow(verifiedUntil: Date, today: Date): boolean {
  return verifiedUntil.getTime() <= addDaysTo(today, REVIEW_WINDOW_DAYS).getTime();
}

// "Verification runs out on 3 Apr 2027" or "ran out on" for Needs you.
export function reviewLine(verifiedUntil: Date | string, expired: boolean): string {
  return `Verification ${expired ? "ran" : "runs"} out on ${formatDay(verifiedUntil)}.`;
}

export const VERIFY_PRESETS: { days: 30 | 90 | 180 | 365; label: string }[] = [
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
  { days: 180, label: "180 days" },
  { days: 365, label: "1 year" },
];
