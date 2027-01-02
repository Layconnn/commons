import { describe, expect, it } from "vitest";

import type { MessageItem } from "@repo/validators/message";
import { announcementFor } from "@/components/live/LiveProvider";
import { buildTimeline, byTime, dayLabel, firstLine, firstUnreadId, sharesHeader } from "./timeline";

// The message log's shape (real time FRD, F5, FR-17, FR-24).

const ada = { id: "u-ada", label: "Ada Lovelace", username: "ada", avatarKey: null };
const sam = { id: "u-sam", label: "Sam Okoro", username: "sam", avatarKey: null };

let counter = 0;
function message(author: typeof ada, at: string, extra: Partial<MessageItem> = {}): MessageItem {
  counter += 1;
  return {
    id: `m${String(counter).padStart(4, "0")}`, conversationId: "c1", workspaceId: "w1", kind: "USER", author, body: `Message ${counter}`,
    metadata: null, replyTo: null, reactions: [], attachments: [], pollId: null, promotedDecision: null,
    createdAt: new Date(at), editedAt: null, deletedAt: null, clientNonce: null, ...extra,
  };
}

describe("timeline", () => {
  const now = new Date("2026-12-31T15:00:00");

  it("labels days as Today, Yesterday, or the weekday and date", () => {
    expect(dayLabel(new Date("2026-12-31T09:00:00"), now)).toBe("Today");
    expect(dayLabel(new Date("2026-12-30T23:59:00"), now)).toBe("Yesterday");
    expect(dayLabel(new Date("2026-12-28T10:00:00"), now)).toBe("Monday 28 December");
    expect(dayLabel(new Date("2025-12-28T10:00:00"), now)).toBe("Sunday 28 December 2025");
  });

  it("groups one author's messages within five minutes, and breaks on a new author, kind, day or gap", () => {
    const first = message(ada, "2026-12-31T10:00:00");
    expect(sharesHeader(first, message(ada, "2026-12-31T10:04:59"))).toBe(true);
    expect(sharesHeader(first, message(ada, "2026-12-31T10:05:01"))).toBe(false);
    expect(sharesHeader(first, message(sam, "2026-12-31T10:01:00"))).toBe(false);
    expect(sharesHeader(first, message(ada, "2026-12-31T10:01:00", { kind: "POLL" }))).toBe(false);
    expect(sharesHeader(message(ada, "2026-12-30T23:59:00"), message(ada, "2026-12-31T00:01:00"))).toBe(false);
    expect(sharesHeader(first, message({ ...ada, id: null as unknown as string }, "2026-12-31T10:01:00"))).toBe(false);
  });

  it("places day dividers and the New messages line, which also starts a new header", () => {
    const yesterday = message(ada, "2026-12-30T18:00:00");
    const one = message(ada, "2026-12-31T10:00:00");
    const two = message(ada, "2026-12-31T10:01:00");
    const three = message(ada, "2026-12-31T10:02:00");
    const entries = buildTimeline([yesterday, one, two, three], { unreadId: three.id, now });
    expect(entries.map((entry) => (entry.type === "message" ? `${entry.message.id}${entry.grouped ? "+" : ""}` : entry.type === "day" ? entry.label : "unread")))
      .toEqual(["Yesterday", yesterday.id, "Today", one.id, `${two.id}+`, "unread", three.id]);
  });

  it("finds the first unread message from someone else after the read point", () => {
    const mine = message(ada, "2026-12-31T10:00:00");
    const system = message(sam, "2026-12-31T10:01:00", { kind: "SYSTEM" });
    const deleted = message(sam, "2026-12-31T10:02:00", { deletedAt: new Date() });
    const theirs = message(sam, "2026-12-31T10:03:00");
    expect(firstUnreadId([mine, system, deleted, theirs], new Date("2026-12-31T09:00:00"), ada.id)).toBe(theirs.id);
    expect(firstUnreadId([mine, theirs], new Date("2026-12-31T11:00:00"), ada.id)).toBeNull();
    expect(firstUnreadId([theirs], null, ada.id)).toBeNull();
  });

  it("orders by time, then id, and takes a first line for titles", () => {
    const a = { id: "b", createdAt: new Date("2026-12-31T10:00:00") };
    const b = { id: "a", createdAt: new Date("2026-12-31T10:00:00") };
    const c = { id: "c", createdAt: new Date("2026-12-31T09:00:00") };
    expect([a, b, c].sort(byTime).map((item) => item.id)).toEqual(["c", "a", "b"]);
    expect(firstLine("\n  Ship   on Friday?\nMore", 240)).toBe("Ship on Friday?");
    expect(firstLine("x".repeat(300), 10)).toBe(`${"x".repeat(9)}…`);
  });

  it("announces new messages in batches with the person and the conversation (NFR-4)", () => {
    expect(announcementFor([{ group: "message", from: "Ada", place: "#design" }, { group: "message", from: "Ada", place: "#design" }, { group: "message", from: "Ada", place: "#design" }]))
      .toBe("3 new messages from Ada in #design.");
    expect(announcementFor([{ group: "message", from: "Ada", place: "#design" }, { group: "message", from: "Sam", place: "#design" }])).toBe("2 new messages in #design.");
    expect(announcementFor([{ group: "message", from: "Ada", place: "#design" }])).toBe("1 new message from Ada in #design.");
  });
});
