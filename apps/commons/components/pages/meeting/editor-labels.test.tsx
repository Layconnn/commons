import { describe, expect, it } from "vitest";

import { getPageSchema } from "@/lib/pages/schema";

import { decisionLineMarks } from "./DecisionLineLabels";
import { taskChipSpecs } from "./TaskChips";

// The editor's meeting labels (knowledge FRD, F14 step 2; FR-65, FR-67):
// where "Decision" labels and to-do chips go, from the ProseMirror document.

const text = (value: string) => ({ type: "text", text: value });
const node = (json: object) => getPageSchema().nodeFromJSON(json);
const todo = (attrs: object, ...content: object[]) => ({ type: "taskItem", attrs: { checked: false, ...attrs }, content: [{ type: "paragraph", content }] });

describe("decisionLineMarks", () => {
  it("labels Decision to record blocks and prefixed lines, proposed when an embed follows", () => {
    const doc = node({ type: "doc", content: [
      { type: "paragraph", content: [text("Notes")] },
      { type: "paragraph", content: [text("Decided: book the hall")] },
      { type: "decisionEmbed", attrs: { decisionId: "d1" } },
      { type: "decisionDraft", content: [text("Hire two designers")] },
      { type: "decisionDraft" },
      { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [text("Agreed: demos")] }] }] },
      { type: "taskList", content: [todo({}, text("Decided: an action, not a line"))] },
    ] });
    const marks = decisionLineMarks(doc);
    expect(marks.map((mark) => mark.proposed)).toEqual([true, false, false]);
    for (const mark of marks) expect(doc.resolve(mark.at).parent.isTextblock).toBe(true);
    expect(doc.resolve(marks[0]!.at).parent.textContent).toBe("Decided: book the hall");
    expect(doc.resolve(marks[2]!.at).parent.textContent).toBe("Agreed: demos");
  });
});

describe("taskChipSpecs", () => {
  const today = new Date("2027-01-10T00:00:00.000Z");

  it("adds No owner, Overdue or Due today, and Follow-up at the end of the to-do's line", () => {
    const doc = node({ type: "doc", content: [{ type: "taskList", content: [
      todo({}, text("Write the brief")),
      todo({ decisionId: "d1" }, { type: "mention", attrs: { id: "u1", label: "Ada" } }, text(" call "), { type: "dateChip", attrs: { date: "2027-01-08" } }),
      todo({}, { type: "mention", attrs: { id: "u1", label: "Ada" } }, { type: "dateChip", attrs: { date: "2027-01-10" } }),
      todo({ checked: true }, text("Done already")),
      todo({}, { type: "mention", attrs: { id: "u1", label: "Ada" } }, { type: "dateChip", attrs: { date: "2027-02-01" } }),
    ] }] });
    const specs = taskChipSpecs(doc, today);
    expect(specs.map((spec) => spec.chips.map((chip) => chip.text))).toEqual([["No owner"], ["Overdue", "Follow-up"], ["Due today"]]);
    const end = doc.resolve(specs[0]!.at);
    expect(end.parent.textContent).toBe("Write the brief");
    expect(end.parentOffset).toBe(end.parent.content.size);
  });
});
