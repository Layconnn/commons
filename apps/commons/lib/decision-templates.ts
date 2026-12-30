import {
  DECISION_TEMPLATES,
  DECISION_TYPE_LABELS,
  DECISION_TYPES,
  isColumnKey,
  requiredTemplateKey,
  type DecisionType,
  type TemplateField,
} from "@repo/validators/decision";

// Decision types for the form and record page (signature depth FRD, F5,
// FR-13 to FR-15). The table itself lives in @repo/validators so the server
// validates against exactly what the form shows.
export {
  DECISION_TEMPLATES,
  DECISION_TYPE_LABELS,
  DECISION_TYPES,
  columnTemplateKeys,
  jsonTemplateKeys,
  normalizeTemplateFields,
  requiredTemplateKey,
  templateFieldProblems,
  templateText,
  type DecisionType,
  type TemplateField,
} from "@repo/validators/decision";

// One field as the form renders it: where its value is stored, and its limit.
export type TemplateFieldView = TemplateField & { storage: "column" | "template"; max: number };

export function fieldsForType(type: DecisionType): TemplateFieldView[] {
  return DECISION_TEMPLATES[type].map((item) => ({
    ...item,
    storage: isColumnKey(item.key) ? "column" : "template",
    max: item.key === "followUp" ? 2000 : 5000,
  }));
}

// A decision's template values by key, from its columns and templateFields.
export function templateValues(decision: {
  type: DecisionType;
  rationale?: string | null;
  alternatives?: string | null;
  followUp?: string | null;
  templateFields?: unknown;
}): Record<string, string> {
  const stored = decision.templateFields && typeof decision.templateFields === "object" ? decision.templateFields as Record<string, unknown> : {};
  const values: Record<string, string> = {};
  for (const item of DECISION_TEMPLATES[decision.type]) {
    const value = isColumnKey(item.key) ? decision[item.key] : stored[item.key];
    if (typeof value === "string" && value.trim()) values[item.key] = value;
  }
  return values;
}

// Changing type in a draft (FR-15): keys both types share keep their text;
// text in keys the new type lacks is kept in the draft (not shown, not sent)
// until the form closes. Returns the keys that are now hidden but non-empty,
// so the form can say "Fields not in ADR are kept until you close the form."
export function hiddenDraftKeys(draft: Record<string, string>, to: DecisionType): string[] {
  const shown = new Set(DECISION_TEMPLATES[to].map((item) => item.key));
  return Object.entries(draft).filter(([key, value]) => !shown.has(key) && value.trim().length > 0).map(([key]) => key);
}

export function typeChangeNotice(draft: Record<string, string>, to: DecisionType): string | null {
  return hiddenDraftKeys(draft, to).length ? `Fields not in ${DECISION_TYPE_LABELS[to]} are kept until you close the form.` : null;
}

// What a draft sends for a type: column values and templateFields, holding
// only that type's keys.
export function draftPayload(type: DecisionType, draft: Record<string, string>) {
  const columns: { rationale?: string; alternatives?: string; followUp?: string } = {};
  const templateFields: Record<string, string> = {};
  for (const item of DECISION_TEMPLATES[type]) {
    const value = draft[item.key]?.trim();
    if (!value) continue;
    if (isColumnKey(item.key)) columns[item.key] = value;
    else templateFields[item.key] = value;
  }
  return { ...columns, templateFields };
}

// The label of the field a type requires, for marking it on the form.
export function requiredFieldLabel(type: DecisionType): string | null {
  const key = requiredTemplateKey(type);
  return key ? DECISION_TEMPLATES[type].find((item) => item.key === key)?.label ?? null : null;
}
