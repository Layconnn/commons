import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { createDecisionInputSchema, editDecisionInputSchema } from "@repo/validators/decision";

import {
  DECISION_TYPES,
  draftPayload,
  fieldsForType,
  hiddenDraftKeys,
  normalizeTemplateFields,
  requiredFieldLabel,
  requiredTemplateKey,
  templateFieldProblems,
  templateText,
  templateValues,
  typeChangeNotice,
} from "./decision-templates";

// Decision types and their template fields (signature depth FRD, F5, FR-13
// to FR-15, "States and copy").
const base = { workspaceId: "cjld2cjxh0000qzrmn831i7rn", sourceDiscussionId: "cjld2cyuq0000t3rmniod1foy", question: "Which database?", idempotencyKey: randomUUID() };

describe("decision templates", () => {
  it("offers six types with General first and exactly the FRD's fields", () => {
    expect(DECISION_TYPES).toEqual(["GENERAL", "ADR", "RFC", "PRODUCT", "POLICY", "INCIDENT"]);
    expect(fieldsForType("GENERAL").map((field) => field.label)).toEqual(["Why", "Alternatives considered", "Follow-up"]);
    expect(fieldsForType("ADR").map((field) => [field.key, field.storage])).toEqual([["context", "template"], ["consequences", "template"], ["alternatives", "column"]]);
    expect(fieldsForType("RFC").map((field) => field.key)).toEqual(["summary", "motivation", "proposal", "drawbacks", "openQuestions"]);
    expect(fieldsForType("GENERAL").find((field) => field.key === "followUp")?.max).toBe(2000);
  });

  it("each type but General marks one required field", () => {
    expect(requiredTemplateKey("GENERAL")).toBeNull();
    expect(requiredTemplateKey("ADR")).toBe("context");
    expect(requiredTemplateKey("INCIDENT")).toBe("impact");
    expect(requiredFieldLabel("POLICY")).toBe("Who and what it covers");
  });

  it("refuses unknown keys and over-long values (FR-14)", () => {
    expect(templateFieldProblems("ADR", { context: "x", rationale: "no" })).toEqual([{ key: "rationale", message: "ADR decisions have no field \"rationale\"." }]);
    expect(templateFieldProblems("ADR", { context: "x".repeat(5001) })[0]?.key).toBe("context");
    expect(templateFieldProblems("ADR", { context: "x".repeat(5000) })).toEqual([]);
  });

  it("normalizes in field order, drops blanks and joins the text for search", () => {
    expect(normalizeTemplateFields("RFC", { drawbacks: " slow ", summary: "Move to Postgres", proposal: "  " })).toEqual({ summary: "Move to Postgres", drawbacks: "slow" });
    expect(normalizeTemplateFields("RFC", { proposal: "  " })).toBeNull();
    expect(templateText("RFC", { drawbacks: "slow", summary: "Move" })).toBe("Move\n\nslow");
    expect(templateText("GENERAL", {})).toBeNull();
  });

  it("reads values from columns and template fields", () => {
    expect(templateValues({ type: "ADR", alternatives: "MySQL", rationale: "hidden", templateFields: { context: "Growth", stray: "x" } })).toEqual({ context: "Growth", alternatives: "MySQL" });
    expect(templateValues({ type: "GENERAL", rationale: "Because", templateFields: null })).toEqual({ rationale: "Because" });
  });

  it("changing type keeps shared keys and tells what is kept (FR-15)", () => {
    const draft = { rationale: "Because", alternatives: "MySQL", followUp: "" };
    expect(hiddenDraftKeys(draft, "ADR")).toEqual(["rationale"]);
    expect(typeChangeNotice(draft, "ADR")).toBe("Fields not in ADR are kept until you close the form.");
    expect(typeChangeNotice(draft, "GENERAL")).toBeNull();
    expect(draftPayload("ADR", { ...draft, context: "Growth" })).toEqual({ alternatives: "MySQL", templateFields: { context: "Growth" } });
  });

  it("the create and edit validators apply the type's rules", () => {
    expect(createDecisionInputSchema.safeParse({ ...base }).success).toBe(true);
    expect(createDecisionInputSchema.safeParse({ ...base, type: "ADR" }).success).toBe(false);
    expect(createDecisionInputSchema.safeParse({ ...base, type: "ADR", templateFields: { context: "Growth" } }).success).toBe(true);
    expect(createDecisionInputSchema.safeParse({ ...base, type: "ADR", templateFields: { context: "Growth" }, rationale: "Why" }).success).toBe(false);
    expect(createDecisionInputSchema.safeParse({ ...base, type: "ADR", templateFields: { context: "Growth", unknown: "x" } }).success).toBe(false);
    expect(createDecisionInputSchema.safeParse({ ...base, sourceQuote: "A quote" }).success).toBe(false);
    expect(createDecisionInputSchema.safeParse({ ...base, revisitAt: "2027-02-30" }).success).toBe(false);
    const edit = { workspaceId: base.workspaceId, decisionId: base.sourceDiscussionId, expectedVersion: 1 };
    expect(editDecisionInputSchema.safeParse(edit).success).toBe(false);
    expect(editDecisionInputSchema.safeParse({ ...edit, confidence: "HIGH" }).success).toBe(true);
    expect(editDecisionInputSchema.safeParse({ ...edit, type: "POLICY", templateFields: { rule: "x" } }).success).toBe(false);
  });
});
