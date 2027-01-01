import type { NoticeEntry } from "./types";

// The words of a notice (Public Premises FRD, "States and copy").

export function premiseCode(number: number): string {
  return `P-${String(number).padStart(4, "0")}`;
}

// "30 April 2026". A premise's day is the same for every reader, so it is read as UTC.
export function premiseDay(day: string): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${day.slice(0, 10)}T00:00:00Z`));
}

const withoutStop = (text: string) => text.trim().replace(/\.$/, "");

export function insteadSentence(instead: string | null): string | null {
  if (!instead?.trim()) return null;
  return /\s.*\.$/.test(instead.trim()) ? instead.trim() : `The project suggests ${withoutStop(instead)}.`;
}

// The headline in bold, then the rest of the sentence or the next ones.
export function noticeWords(entry: NoticeEntry): { headline: string; rest: string } {
  const headline = withoutStop(entry.notice);
  const after = [entry.kind === "LICENSE" ? entry.holdsWhen?.trim() : null, insteadSentence(entry.instead)].filter(Boolean);
  const day = entry.since ? premiseDay(entry.since) : null;
  if (!day || entry.kind === "END_OF_SUPPORT") {
    const when = day ? `It stopped on ${day}.` : entry.seenOn ? `Seen on ${premiseDay(entry.seenOn)}.` : null;
    return { headline: `${headline}.`, rest: [when, ...after].filter(Boolean).map((part) => ` ${part}`).join("") };
  }
  const from = entry.kind === "LICENSE" && entry.brokenFrom ? ` from version ${entry.brokenFrom},` : "";
  return { headline, rest: [`${from} since ${day}.`, ...after.map((part) => ` ${part}`)].join("") };
}

export function noticeSentence(entry: NoticeEntry): string {
  const { headline, rest } = noticeWords(entry);
  return `${headline}${rest}`;
}
