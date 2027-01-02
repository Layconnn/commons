import type { CatchUpWindow, ChangeSection } from "@repo/validators/intelligence";

// Catch me up's words (H6 FRD, F3, States and copy), shared by the page, the
// Home cards and their tests.

export const WINDOW_OPTIONS: ReadonlyArray<{ value: CatchUpWindow; label: string }> = [
  { value: "visit", label: "Since your last visit" },
  { value: "day", label: "Last day" },
  { value: "3days", label: "Last 3 days" },
  { value: "week", label: "Last week" },
];

export const WINDOW_LABELS: Record<CatchUpWindow, string> = Object.fromEntries(WINDOW_OPTIONS.map((option) => [option.value, option.label])) as Record<CatchUpWindow, string>;

export const CAPPED_NOTICE = "A lot happened. Here is the last week.";
export const CAUGHT_UP = "You're caught up.";

const DAY_MS = 24 * 60 * 60 * 1000;

// "Tuesday 16:40" within the last week, "today 09:12", or "3 Dec 16:40".
export function sinceLabel(value: string | Date, now = Date.now(), long = true): string {
  const date = new Date(value);
  const time = date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const today = new Date(now);
  if (date.toDateString() === today.toDateString()) return `today ${time}`;
  if (now - date.getTime() < 6 * DAY_MS) return `${date.toLocaleDateString("en-GB", { weekday: long ? "long" : "short" })} ${time}`;
  return `${date.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ${time}`;
}

// "23 changes since Tuesday 16:40" (F3.1).
export function changesSinceLabel(count: number, since: string | Date, now = Date.now()): string {
  return `${count} ${count === 1 ? "change" : "changes"} since ${sinceLabel(since, now)}`;
}

// The window line under the title: "Since your last visit · Tue 16:40".
export function windowLine(window: CatchUpWindow, from: string, now = Date.now()): string {
  return window === "visit" ? `${WINDOW_LABELS.visit} · ${sinceLabel(from, now, false)}` : WINDOW_LABELS[window];
}

// FR-21: the brief is made from eligible changes only (private sources on
// free terms are listed, never sent).
export function eligibleCount(sections: ChangeSection[]): number {
  return sections.reduce((sum, section) => sum + section.items.filter((item) => item.eligible).length, 0);
}

export function nothingChanged(from: string, now = Date.now()): string {
  return `${CAUGHT_UP} Nothing changed since ${sinceLabel(from, now)}.`;
}
