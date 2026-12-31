import { describe, expect, it } from "vitest";

import type { PropertyDef } from "@repo/validators/database";

import { FILTER_OPS_BY_TYPE, cellText, checkValue, filterApplies, newProperty, newShortId, planRetype, retypeNotice } from "./values";

const select: PropertyDef = {
  id: "p_status", name: "Status", type: "select",
  options: [{ id: "o_todo", label: "To do", color: "gray" }, { id: "o_done", label: "Done", color: "green" }],
};
const multi: PropertyDef = { ...select, id: "p_tags", name: "Tags", type: "multiSelect" };
const text: PropertyDef = { id: "p_notes", name: "Notes", type: "text" };

describe("database values", () => {
  it("checks a value against its property (FR-46)", () => {
    expect(checkValue(select, { type: "select", value: "o_done" })).toEqual({ ok: true, value: { type: "select", value: "o_done" } });
    expect(checkValue(select, { type: "select", value: "o_gone" })).toMatchObject({ ok: false });
    expect(checkValue(select, { type: "text", value: "Done" })).toEqual({ ok: false, message: "Status takes a select value." });
    expect(checkValue(multi, { type: "multiSelect", value: ["o_todo", "o_todo"] })).toEqual({ ok: true, value: { type: "multiSelect", value: ["o_todo"] } });
    expect(checkValue(multi, { type: "multiSelect", value: [] })).toEqual({ ok: true, value: null });
    expect(checkValue(text, { type: "text", value: "   " })).toEqual({ ok: true, value: null });
    expect(checkValue({ id: "c", name: "Created", type: "createdTime" }, { type: "text", value: "x" })).toEqual({ ok: false, message: "Created is filled in automatically." });
    // A date property without time drops a time.
    expect(checkValue({ id: "d", name: "Due", type: "date", format: "date" }, { type: "date", value: "2027-01-05", time: "09:00" })).toEqual({ ok: true, value: { type: "date", value: "2027-01-05" } });
    expect(checkValue({ id: "t", name: "Title", type: "title" }, { type: "text", value: "x".repeat(201) })).toMatchObject({ ok: false });
  });

  it("converts text and numbers, and select, multi-select and text (FR-45)", () => {
    const toNumber = planRetype(text, "number");
    expect(toNumber.convert({ type: "text", value: "1,200" })).toEqual({ type: "number", value: 1200 });
    expect(toNumber.convert({ type: "text", value: "high" })).toBeNull();
    expect(toNumber.property).toMatchObject({ type: "number", format: "plain" });

    expect(planRetype({ id: "n", name: "Score", type: "number" }, "text").convert({ type: "number", value: 3.5 })).toEqual({ type: "text", value: "3.5" });

    const toMulti = planRetype(select, "multiSelect");
    expect(toMulti.convert({ type: "select", value: "o_done" })).toEqual({ type: "multiSelect", value: ["o_done"] });
    expect(toMulti.property.options).toEqual(select.options);

    expect(planRetype(multi, "select").convert({ type: "multiSelect", value: ["o_todo", "o_done"] })).toEqual({ type: "select", value: "o_todo" });
    expect(planRetype(multi, "text").convert({ type: "multiSelect", value: ["o_todo", "o_done"] })).toEqual({ type: "text", value: "To do, Done" });

    // Text becomes options, one per distinct value (case-insensitive).
    const toSelect = planRetype(text, "select", ["High", "low", "high"]);
    expect(toSelect.property.options?.map((option) => option.label)).toEqual(["High", "low"]);
    expect(toSelect.convert({ type: "text", value: "HIGH" })).toEqual({ type: "select", value: toSelect.property.options![0]!.id });
    const toTags = planRetype(text, "multiSelect", ["a, b", "b"]);
    expect(toTags.property.options?.map((option) => option.label)).toEqual(["a", "b"]);
    expect(toTags.convert({ type: "text", value: "a, b" })).toEqual({ type: "multiSelect", value: toTags.property.options!.map((option) => option.id) });

    // Everything else clears.
    expect(planRetype(select, "date").convert({ type: "select", value: "o_done" })).toBeNull();
    expect(planRetype(text, "url").convert({ type: "text", value: "https://commons.example" })).toEqual({ type: "url", value: "https://commons.example" });
    expect(planRetype(text, "url").convert({ type: "text", value: "javascript:alert(1)" })).toBeNull();
  });

  it("states how many values a type change clears (FRD copy)", () => {
    expect(retypeNotice("Priority", "number", 4)).toBe("Changing Priority to Number clears 4 values that aren't numbers.");
    expect(retypeNotice("Priority", "number", 1)).toBe("Changing Priority to Number clears 1 value that isn't a number.");
    expect(retypeNotice("Owner", "date", 2)).toBe("Changing Owner to Date clears 2 values.");
  });

  it("names the operators each type takes (FR-48)", () => {
    expect(FILTER_OPS_BY_TYPE.number).toEqual(["eq", "neq", "lt", "gt", "isEmpty"]);
    expect(filterApplies("multiSelect", "contains")).toBe(true);
    expect(filterApplies("checkbox", "isEmpty")).toBe(false);
    expect(filterApplies("decision", "statusIs")).toBe(true);
  });

  it("reads cells as text for cards and screen readers", () => {
    expect(cellText(select, { type: "select", value: "o_done" })).toBe("Done");
    expect(cellText({ id: "n", name: "Done", type: "number", format: "percent" }, { type: "number", value: 40 })).toBe("40%");
    expect(cellText({ id: "d", name: "Due", type: "date" }, { type: "date", value: "2027-04-03" })).toBe("3 Apr 2027");
    expect(cellText({ id: "x", name: "Decision", type: "decision" }, { type: "decisionView", value: "d1", status: "DECIDED", question: "Ship it?" })).toBe("Ship it? (Decided)");
    expect(cellText({ id: "x", name: "Decision", type: "decision" }, { type: "decisionView", value: "d1", status: null, question: null })).toBe("Decision unavailable");
  });

  it("makes short ids unique in a schema", () => {
    let calls = 0;
    // The first draw collides; the second doesn't.
    const random = () => (calls++ < 6 ? 0 : 0.5);
    expect(newShortId("p", ["p_aaaaaa"], random)).not.toBe("p_aaaaaa");
    expect(newProperty("Status", "select", [])).toMatchObject({ name: "Status", type: "select", options: [] });
    expect(newProperty("Due", "date", [])).toMatchObject({ format: "date" });
  });
});
