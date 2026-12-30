import { describe, expect, it } from "vitest";

import { isDue, monthsFromNowInput, outcomeReviewLabel, revisitLabel, storedDayInput, tomorrowInput } from "./decisionDates";
import { revisionChanges, revisionEntries, type RevisionSnapshot } from "./revisionContent";

const base: RevisionSnapshot = {
  question: "Which queue?", outcome: "BullMQ", rationale: "Simple", alternatives: null, followUp: null,
  type: "GENERAL", templateFields: null, optionsMatrix: null, confidence: null, reversibility: null,
  ownerId: "user-1", ownerLabel: "Maya", assumptions: null, revisitAt: null, outcomeReviewAt: null,
};

describe("revision content (FR-42)", () => {
  it("names what changed between neighbouring revisions", () => {
    expect(revisionChanges(undefined, base)).toEqual([]);
    expect(revisionChanges(base, { ...base })).toEqual([]);
    expect(revisionChanges(base, {
      ...base, type: "ADR", rationale: null, templateFields: { context: "Load" }, confidence: "HIGH", ownerId: "user-2", ownerLabel: "Sam",
      assumptions: [{ id: "a", text: "Flat traffic", state: "HOLDING", note: null }], revisitAt: "2027-03-01T00:00:00.000Z",
    })).toEqual(["Type", "Context", "Confidence", "Owner", "Assumptions", "Revisit date"]);
    expect(revisionChanges(base, { ...base, optionsMatrix: { criteria: [], options: [], chosenOptionId: null } })).toEqual(["Options matrix"]);
  });

  it("lists the recorded content with the type's labels, matrix totals and details", () => {
    const entries = revisionEntries({
      ...base, type: "INCIDENT", rationale: null, templateFields: { impact: "Checkout down" }, reversibility: "COSTLY",
      optionsMatrix: { criteria: [{ id: "c1", label: "Cost", weight: 2 }], options: [{ id: "o1", label: "Roll back", scores: { c1: 5 } }, { id: "o2", label: "Patch", scores: { c1: 3 } }], chosenOptionId: "o1" },
      assumptions: [{ id: "a", text: "No data lost", state: "FAILED", note: null }], outcomeReviewAt: new Date("2027-04-01T00:00:00Z"),
    });
    const byLabel = Object.fromEntries(entries.map((entry) => [entry.label, entry.value]));
    expect(byLabel.Type).toBe("Incident");
    expect(byLabel.Impact).toBe("Checkout down");
    expect(byLabel.Cause).toBe("Not recorded");
    expect(byLabel["Options matrix"]).toBe("Roll back: 10, Patch: 6. Chosen: Roll back");
    expect(byLabel.Reversibility).toBe("Costly to undo");
    expect(byLabel.Owner).toBe("Maya");
    expect(byLabel.Assumptions).toBe("Failed: No data lost");
    expect(byLabel["Outcome review date"]).toBe("Apr 1, 2027");
    expect(byLabel.Why).toBeUndefined();
  });

  it("reads older revisions without H2 fields as General", () => {
    const entries = revisionEntries({ question: "Old?", outcome: null, rationale: "Kept", alternatives: null, followUp: null });
    expect(entries.map((entry) => entry.label)).toEqual(["Type", "Question", "Outcome", "Why", "Alternatives considered", "Follow-up"]);
  });
});

describe("decision dates (FR-22, FR-26)", () => {
  const now = new Date(2027, 0, 31, 10);

  it("offers tomorrow as the earliest day and month quick picks that clamp to the month's end", () => {
    expect(tomorrowInput(now)).toBe("2027-02-01");
    expect(monthsFromNowInput(1, now)).toBe("2027-02-28");
    expect(monthsFromNowInput(12, now)).toBe("2028-01-31");
  });

  it("reads stored days in UTC and labels revisits and outcome reviews", () => {
    expect(storedDayInput("2027-03-01T00:00:00.000Z")).toBe("2027-03-01");
    expect(storedDayInput(null)).toBe("");
    expect(isDue("2027-01-31T00:00:00.000Z", now)).toBe(true);
    expect(isDue("2027-02-01T00:00:00.000Z", now)).toBe(false);
    expect(revisitLabel(null, now)).toBe("No revisit date");
    expect(revisitLabel("2027-02-10T00:00:00.000Z", now)).toBe("Revisit on Feb 10, 2027");
    expect(revisitLabel("2027-01-02T00:00:00.000Z", now)).toBe("Revisit overdue since Jan 2, 2027");
    expect(outcomeReviewLabel(null, "PROPOSED", now)).toBe("90 days after it is finalized");
    expect(outcomeReviewLabel(null, "DECIDED", now)).toBe("No outcome review");
    expect(outcomeReviewLabel("2027-01-02T00:00:00.000Z", "DECIDED", now)).toBe("Outcome review due since Jan 2, 2027");
  });
});
