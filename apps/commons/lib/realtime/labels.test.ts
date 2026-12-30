import { describe, expect, it } from "vitest";

import {
  conversationLabel,
  conversationSourceTitle,
  mentionCountLabel,
  presenceLabel,
  scheduledFailureText,
  systemLineText,
  unreadBadge,
  unreadCountLabel,
} from "./labels";

// Conversation words (real time FRD, States and copy).
const ada = { label: "Ada Lovelace" };
const people = (...names: string[]) => names.map((label) => ({ label }));

describe("conversation labels", () => {
  it("names channels, direct messages, yourself and groups", () => {
    expect(conversationLabel({ kind: "PUBLIC_CHANNEL", name: "design", others: [] })).toBe("#design");
    expect(conversationLabel({ kind: "PRIVATE_CHANNEL", name: "hiring", others: [] })).toBe("#hiring");
    expect(conversationLabel({ kind: "DIRECT", name: null, others: [ada] })).toBe("Ada Lovelace");
    expect(conversationLabel({ kind: "DIRECT", name: null, others: [], self: ada })).toBe("Ada Lovelace (you)");
    expect(conversationLabel({ kind: "GROUP", name: null, others: people("Ada Lovelace", "Sam Okoro", "Lin Wu") })).toBe("Ada, Sam and Lin");
    expect(conversationLabel({ kind: "GROUP", name: null, others: people("Ada Lovelace", "Sam Okoro") })).toBe("Ada and Sam");
    expect(conversationLabel({ kind: "GROUP", name: null, others: people("Ada", "Sam", "Lin", "Kofi", "Mei", "Raj") })).toBe("Ada, Sam and 4 others");
  });

  it("never puts a private conversation's name on a decision", () => {
    expect(conversationSourceTitle("PUBLIC_CHANNEL", "design")).toBe("#design");
    expect(conversationSourceTitle("PRIVATE_CHANNEL", "hiring")).toBe("A private channel");
    expect(conversationSourceTitle("DIRECT", null)).toBe("A direct message");
    expect(conversationSourceTitle("GROUP", null)).toBe("A direct message");
  });
});

describe("badges and presence", () => {
  it("caps unread counts at 99+ and words them for screen readers", () => {
    expect(unreadBadge(0)).toBe("0");
    expect(unreadBadge(42)).toBe("42");
    expect(unreadBadge(100)).toBe("99+");
    expect(mentionCountLabel(1)).toBe("1 mention");
    expect(mentionCountLabel(3)).toBe("3 mentions");
    expect(unreadCountLabel(150)).toBe("99+ unread messages");
  });

  it("says Active, Away or Do not disturb until a time", () => {
    const now = new Date("2027-01-04T10:00:00Z");
    expect(presenceLabel("active")).toBe("Active");
    expect(presenceLabel("away")).toBe("Away");
    expect(presenceLabel("active", { dndUntil: new Date("2027-01-04T14:00:00Z"), timeZone: "UTC", now })).toBe("Do not disturb until 14:00");
    // An ended do not disturb no longer shows.
    expect(presenceLabel("active", { dndUntil: new Date("2027-01-04T09:00:00Z"), timeZone: "UTC", now })).toBe("Active");
  });
});

describe("system lines and failures", () => {
  const names: Record<string, string> = { u2: "Sam", u3: "Lin" };
  const nameOf = (id: string) => names[id] ?? "Someone";

  it("renders every system line from its metadata", () => {
    expect(systemLineText({ action: "joined" }, "Ada", nameOf)).toBe("Ada joined.");
    expect(systemLineText({ action: "left" }, "Ada", nameOf)).toBe("Ada left.");
    expect(systemLineText({ action: "added", userIds: ["u2", "u3"] }, "Ada", nameOf)).toBe("Ada added Sam and Lin.");
    expect(systemLineText({ action: "removed", userIds: ["u2"] }, "Ada", nameOf)).toBe("Ada removed Sam.");
    expect(systemLineText({ action: "topic", topic: "Q1 launch" }, "Ada", nameOf)).toBe("Ada set the topic: Q1 launch");
    expect(systemLineText({ action: "renamed", name: "design-team" }, "Ada", nameOf)).toBe("Ada renamed the channel to #design-team.");
    expect(systemLineText({ action: "archived" }, "Ada", nameOf)).toBe("Ada archived the channel.");
    expect(systemLineText({ action: "discussion_started", title: "Pricing" }, "Ada", nameOf)).toBe("Ada started a discussion: Pricing");
    expect(systemLineText({ action: "decision_proposed", title: "Ship Friday?" }, "Ada", nameOf)).toBe("Ada proposed a decision: Ship Friday?");
  });

  it("explains failed scheduled sends", () => {
    expect(scheduledFailureText("LEFT", "#design")).toBe("Not sent: you're no longer in #design.");
    expect(scheduledFailureText("ARCHIVED", "#design")).toBe("Not sent: the channel was archived.");
    expect(scheduledFailureText("DELETED", "Pricing")).toBe("Not sent: the discussion was deleted.");
  });
});
