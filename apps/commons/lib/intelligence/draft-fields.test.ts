import { describe, expect, it } from "vitest";

import { DECISION_TEMPLATES, DECISION_TYPES } from "@repo/validators/decision";
import { draftFormFields, draftFormValues, type DraftText } from "./draft-fields";

// An AI draft as the create form's fields, per decision type (H6 FRD, FR-34).

const draft = (overrides: Partial<DraftText> = {}): DraftText => ({
  question: "Use Postgres for search?",
  type: "GENERAL",
  outcome: "Use PostgreSQL full-text search.",
  rationale: "One database to run.",
  alternatives: ["Elasticsearch", "Algolia"],
  followUps: ["Add the GIN index"],
  openQuestions: ["Do we need fuzzy matching?"],
  disagreement: [{ who: "Sam", why: "Relevance will be worse." }],
  ...overrides,
});

describe("draftFormFields", () => {
  it("fills General's own fields and puts open questions and disagreement under headings in Why", () => {
    const fields = draftFormFields(draft());
    expect(fields.alternatives).toBe("- Elasticsearch\n- Algolia");
    expect(fields.followUp).toBe("- Add the GIN index");
    expect(fields.rationale).toBe("One database to run.\n\n### Open questions\n- Do we need fuzzy matching?\n\n### Disagreement\n- Sam: Relevance will be worse.");
  });

  it("uses the type's own open questions field (RFC) and appends what the type has no field for", () => {
    const fields = draftFormFields(draft({ type: "RFC" }));
    expect(fields.openQuestions).toBe("- Do we need fuzzy matching?");
    expect(fields.summary).toBe([
      "One database to run.",
      "### Alternatives considered\n- Elasticsearch\n- Algolia",
      "### Follow-ups\n- Add the GIN index",
      "### Disagreement\n- Sam: Relevance will be worse.",
    ].join("\n\n"));
    expect(Object.keys(fields).sort()).toEqual(["openQuestions", "summary"]);
  });

  it("only ever fills the chosen type's keys, reasoning in its first field", () => {
    for (const type of DECISION_TYPES) {
      const fields = draftFormFields(draft({ type }));
      const keys = DECISION_TEMPLATES[type].map((item) => item.key);
      expect(Object.keys(fields).every((key) => keys.includes(key))).toBe(true);
      expect(fields[keys[0]!]).toContain("One database to run.");
      expect(fields[keys[0]!]).toContain("### Disagreement");
    }
  });

  it("leaves empty parts out, and keeps each field within its limit", () => {
    expect(draftFormFields(draft({ rationale: null, alternatives: [], followUps: [], openQuestions: [], disagreement: [] }))).toEqual({});
    expect(draftFormFields(draft({ rationale: null, alternatives: [], followUps: [], openQuestions: [] })).rationale).toBe("### Disagreement\n- Sam: Relevance will be worse.");
    const long = draftFormFields(draft({ followUps: Array.from({ length: 8 }, () => "x".repeat(400)) }));
    expect(long.followUp!.length).toBe(2000);
    expect(long.followUp!.endsWith("…")).toBe(true);
  });

  it("gives the form its question, outcome and type", () => {
    const values = draftFormValues(draft({ question: "  Use\nPostgres?  ", type: "ADR" }));
    expect(values).toMatchObject({ question: "Use Postgres?", outcome: "Use PostgreSQL full-text search.", type: "ADR" });
    expect(values.fields.context).toContain("One database to run.");
    expect(draftFormValues(draft({ question: "q".repeat(300) })).question.length).toBe(240);
  });
});
