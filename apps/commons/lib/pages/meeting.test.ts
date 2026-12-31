import { describe, expect, it } from "vitest";

import { blockOrder, dueLabel, dueState, findAttendees, findDecisionLines, hasTaskItem, isDecisionText, questionFromLine } from "./meeting";

// Meeting notes detection (knowledge FRD, F14; FR-64 to FR-67).

const text = (value: string) => ({ type: "text", text: value });
const mention = (id: string, label: string) => ({ type: "mention", attrs: { id, label } });
const p = (blockId: string, ...content: object[]) => ({ type: "paragraph", attrs: { blockId }, content });
const heading = (blockId: string, value: string) => ({ type: "heading", attrs: { blockId, level: 2 }, content: [text(value)] });
const draft = (blockId: string, value: string) => ({ type: "decisionDraft", attrs: { blockId }, ...(value ? { content: [text(value)] } : {}) });
const embed = (blockId: string, decisionId: string) => ({ type: "decisionEmbed", attrs: { blockId, decisionId } });
const item = (blockId: string, value: string) => ({ type: "listItem", attrs: { blockId }, content: [p(`${blockId}p`, text(value))] });
const todo = (blockId: string, value: string) => ({ type: "taskItem", attrs: { blockId, checked: false }, content: [p(`${blockId}p`, text(value))] });
const doc = (...content: object[]) => ({ type: "doc", content });

describe("decision prefixes (FR-65)", () => {
  it("accepts Decision:, Decided: and Agreed: in any case after spaces", () => {
    expect(isDecisionText("Decision: ship it")).toBe(true);
    expect(isDecisionText("  decided : ship it")).toBe(true);
    expect(isDecisionText("AGREED: ship it")).toBe(true);
    expect(isDecisionText("We decided: ship it")).toBe(false);
    expect(isDecisionText("Decisions: later")).toBe(false);
  });

  it("makes the question from the line without its prefix, up to 240 characters (FR-66)", () => {
    expect(questionFromLine("Decided:   Move   the launch to Monday ")).toBe("Move the launch to Monday");
    expect(questionFromLine(`Agreed: ${"a".repeat(300)}`)).toHaveLength(240);
    expect(questionFromLine("Decided:")).toBe("");
  });
});

describe("findDecisionLines", () => {
  it("finds Decision to record blocks and prefixed paragraphs and list items, not to-dos", () => {
    const lines = findDecisionLines(doc(
      p("a", text("Notes about the venue")),
      p("b", text("Decided: book the hall")),
      draft("c", "We will hire two designers"),
      draft("empty", ""),
      { type: "bulletList", attrs: { blockId: "l" }, content: [item("d", "Agreed: weekly demos"), item("e", "Just a note")] },
      { type: "taskList", attrs: { blockId: "t" }, content: [todo("f", "Decided: not a line, an action")] },
    ));
    expect(lines.map((line) => [line.blockId, line.source, line.question])).toEqual([
      ["b", "prefix", "book the hall"],
      ["c", "block", "We will hire two designers"],
      ["d", "prefix", "weekly demos"],
    ]);
    expect(lines[0]!.quote).toBe("Decided: book the hall");
  });

  it("marks a line proposed when an embed follows it or a decision came from its block", () => {
    const lines = findDecisionLines(doc(
      p("b", text("Decided: book the hall")),
      embed("x", "cdecision000000000000001"),
      draft("c", "Hire two designers"),
      p("d", text("Agreed: weekly demos")),
    ), new Map([["c", "cdecision000000000000002"]]));
    expect(lines.map((line) => line.proposedDecisionId)).toEqual(["cdecision000000000000001", "cdecision000000000000002", null]);
  });
});

describe("findAttendees (FR-64)", () => {
  it("reads mentions under an Attendees heading until the next heading, and on an Attendees: line", () => {
    const attendees = findAttendees(doc(
      heading("h1", "Attendees"),
      p("a", mention("u1", "Ada"), text(" "), mention("u2", "Sam")),
      p("b", mention("u1", "Ada")),
      heading("h2", "Notes"),
      p("c", mention("u3", "Lee"), text(" said hello")),
      p("d", text("Attendees: "), mention("u4", "Kim")),
    ));
    expect(attendees).toEqual([{ id: "u1", label: "Ada" }, { id: "u2", label: "Sam" }, { id: "u4", label: "Kim" }]);
  });
});

describe("helpers", () => {
  it("orders blocks as written and finds to-dos by block id", () => {
    const content = doc(p("a", text("x")), { type: "taskList", attrs: { blockId: "t" }, content: [todo("f", "Call the venue")] });
    expect([...blockOrder(content).keys()]).toEqual(["a", "t", "f", "fp"]);
    expect(hasTaskItem(content, "f")).toBe(true);
    expect(hasTaskItem(content, "a")).toBe(false);
  });

  it("words due dates against today (FR-69)", () => {
    const today = new Date("2027-01-10T00:00:00.000Z");
    expect(dueState(null, today)).toBe("none");
    expect(dueState(new Date("2027-01-09T00:00:00.000Z"), today)).toBe("overdue");
    expect(dueState("2027-01-10T00:00:00.000Z", today)).toBe("today");
    expect(dueState(new Date("2027-01-11T00:00:00.000Z"), today)).toBe("upcoming");
    expect(dueLabel(new Date("2027-01-10T00:00:00.000Z"), today)).toBe("Due today");
    expect(dueLabel(new Date("2027-01-08T00:00:00.000Z"), today)).toBe("Overdue · 8 Jan");
    expect(dueLabel(new Date("2028-02-01T00:00:00.000Z"), today)).toBe("Due 1 Feb 2028");
  });
});
