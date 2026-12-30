import type { MessageItem } from "@repo/validators/message";

import { GROUPING_WINDOW_MS } from "@/lib/realtime/limits";

// The message log's shape (real time FRD, F5, FR-17, FR-24): day dividers,
// author grouping (consecutive messages within 5 minutes share one header),
// and the "New messages" line before the first unread message.

export type TimelineEntry =
  | { type: "day"; key: string; label: string; date: Date }
  | { type: "unread"; key: "unread" }
  | { type: "message"; key: string; message: MessageItem; grouped: boolean };

const dayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;

// "Today", "Yesterday", "Monday 28 December", and the year when it is not this year.
export function dayLabel(date: Date, now = new Date()): string {
  if (dayKey(date) === dayKey(now)) return "Today";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (dayKey(date) === dayKey(yesterday)) return "Yesterday";
  const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "long" }).format(date);
  const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" }).format(date);
  return `${weekday} ${day}${date.getFullYear() === now.getFullYear() ? "" : ` ${date.getFullYear()}`}`;
}

const groupable = (message: MessageItem) => message.kind === "USER" || message.kind === "ME";

// Whether a message shares the header of the one before it.
export function sharesHeader(previous: MessageItem | undefined, message: MessageItem): boolean {
  if (!previous || !groupable(previous) || !groupable(message)) return false;
  if (!message.author.id || previous.author.id !== message.author.id) return false;
  if (dayKey(new Date(previous.createdAt)) !== dayKey(new Date(message.createdAt))) return false;
  return new Date(message.createdAt).getTime() - new Date(previous.createdAt).getTime() <= GROUPING_WINDOW_MS;
}

// The first message someone else wrote after the read point (FR-24), or null.
export function firstUnreadId(messages: MessageItem[], lastReadAt: Date | string | null, viewerId: string): string | null {
  if (!lastReadAt) return null;
  const readAt = new Date(lastReadAt).getTime();
  const first = messages.find((message) => new Date(message.createdAt).getTime() > readAt && message.author.id !== viewerId && message.kind !== "SYSTEM" && !message.deletedAt);
  return first?.id ?? null;
}

export function buildTimeline(messages: MessageItem[], options: { unreadId?: string | null; now?: Date } = {}): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  let previous: MessageItem | undefined;
  let lastDay: string | null = null;
  for (const message of messages) {
    const date = new Date(message.createdAt);
    const day = dayKey(date);
    let broke = false;
    if (day !== lastDay) {
      entries.push({ type: "day", key: `day-${day}`, label: dayLabel(date, options.now), date });
      lastDay = day;
      broke = true;
    }
    if (options.unreadId && message.id === options.unreadId) {
      entries.push({ type: "unread", key: "unread" });
      broke = true;
    }
    entries.push({ type: "message", key: message.id, message, grouped: !broke && sharesHeader(previous, message) });
    previous = message;
  }
  return entries;
}

// Messages ordered oldest to newest, ties broken by id (TDD, message ordering).
export function byTime(a: Pick<MessageItem, "createdAt" | "id">, b: Pick<MessageItem, "createdAt" | "id">): number {
  const difference = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  return difference !== 0 ? difference : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// The first line of a message, for a discussion title or a decision question.
export function firstLine(body: string, max: number): string {
  const line = body.split("\n").map((part) => part.replace(/\s+/g, " ").trim()).find(Boolean) ?? "";
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}
