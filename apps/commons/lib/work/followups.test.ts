import { describe, expect, it } from "vitest";

import { followUpLines, normalizeLine, stripMarkers } from "./followups";

// Follow-up candidates (work TDD, test plan; FRD FR-18).

describe("follow-up lines", () => {
  it("takes every non-empty line of a General decision's follow-up, markers removed", () => {
    const followUp = [
      "- Update the runbook",
      "* Tell support",
      "+ Ship the migration",
      "1. Write the post",
      "2) Review in a week",
      "[ ] Book the room",
      "- [x] Order snacks",
      "",
      "   ",
      "Plain line without a marker",
    ].join("\n");
    expect(followUpLines({ type: "GENERAL", followUp })).toEqual([
      "Update the runbook",
      "Tell support",
      "Ship the migration",
      "Write the post",
      "Review in a week",
      "Book the room",
      "Order snacks",
      "Plain line without a marker",
    ]);
  });

  it("drops repeated lines and cuts each to 200 characters", () => {
    const long = "x".repeat(250);
    expect(followUpLines({ type: "GENERAL", followUp: `- A\n- a \n${long}` })).toEqual(["A", "x".repeat(200)]);
    expect(followUpLines({ type: "GENERAL", followUp: null })).toEqual([]);
  });

  it("uses the last template field with list lines for other types, and only its list lines", () => {
    const templateFields = {
      context: "- Not a follow-up: an earlier field",
      consequences: "We will need to:\n- Rebuild the index\n- Warn customers\nThat is all.",
    };
    expect(followUpLines({ type: "ADR", templateFields, alternatives: "Paragraph only" })).toEqual(["Rebuild the index", "Warn customers"]);
    // The alternatives column is the ADR's last field; with a list it wins.
    expect(followUpLines({ type: "ADR", templateFields, alternatives: "1. Try Elastic" })).toEqual(["Try Elastic"]);
    expect(followUpLines({ type: "POLICY", templateFields: { scope: "Everyone", rule: "No lists here" } })).toEqual([]);
    expect(followUpLines({ type: "INCIDENT", templateFields: null })).toEqual([]);
  });

  it("normalizes for comparison with existing tasks", () => {
    expect(stripMarkers("  - [ ]  Ship it ")).toBe("Ship it");
    expect(normalizeLine("- Ship   IT")).toBe("ship it");
    expect(normalizeLine("Ship it")).toBe(normalizeLine("1. ship it"));
  });
});
