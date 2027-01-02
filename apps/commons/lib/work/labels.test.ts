import { describe, expect, it } from "vitest";

import { PRIORITY_LABELS, STATUS_LABELS, deliveryChipLabel, linkStateLabel, ruleActorLabel } from "./labels";
import { markdownToPlain } from "./plain";
import { boardStatuses, isOpen, priorityRank } from "./statuses";

// Words, statuses and plain text for work (work FRD, States and copy; FR-4,
// FR-22, FR-28, F9.1).

describe("labels", () => {
  it("uses the FRD's words", () => {
    expect(Object.values(STATUS_LABELS)).toEqual(["Backlog", "Todo", "In progress", "In review", "Done", "Canceled"]);
    expect(Object.values(PRIORITY_LABELS)).toEqual(["No priority", "Urgent", "High", "Medium", "Low"]);
    expect(linkStateLabel("OPEN")).toBe("Open");
    expect(linkStateLabel("OPEN", true)).toBe("In review");
    expect(linkStateLabel("MERGED", true)).toBe("Merged");
    expect(ruleActorLabel("Move on PR")).toBe("Commons automation · Move on PR");
  });

  it("writes the delivery chip", () => {
    expect(deliveryChipLabel({ total: 0, done: 0, delivered: false })).toBe("No tasks");
    expect(deliveryChipLabel({ total: 5, done: 2, delivered: false })).toBe("2/5 tasks");
    expect(deliveryChipLabel({ total: 5, done: 4, delivered: true })).toBe("Delivered");
  });
});

describe("statuses", () => {
  it("knows which are open and how boards order them", () => {
    expect(isOpen("BACKLOG")).toBe(true);
    expect(isOpen("IN_REVIEW")).toBe(true);
    expect(isOpen("DONE")).toBe(false);
    expect(isOpen("CANCELED")).toBe(false);
    expect(boardStatuses(false)).not.toContain("CANCELED");
    expect(boardStatuses(true).at(-1)).toBe("CANCELED");
    expect(priorityRank("URGENT")).toBeLessThan(priorityRank("LOW"));
    expect(priorityRank("NONE")).toBe(4);
  });
});

describe("plain text from Markdown", () => {
  it("drops syntax and keeps words on one line", () => {
    expect(markdownToPlain("**Ship** the `index` [today](https://x.test)\n- and _test_ it", 200)).toBe("Ship the index today and test it");
    expect(markdownToPlain("Ask @maya_okafor first", 200)).toBe("Ask @maya_okafor first");
  });

  it("cuts at a word near the limit", () => {
    expect(markdownToPlain("one two three four five", 12)).toBe("one two");
    expect(markdownToPlain("abcdefghijklmnop", 5)).toBe("abcde");
  });
});
