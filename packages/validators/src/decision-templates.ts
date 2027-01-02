// Decision types and their template fields (signature depth FRD, "States and
// copy"; FR-13, FR-14). One table shared by the server validator and the
// form (apps/commons/lib/decision-templates.ts re-exports it with UI helpers).
//
// GENERAL's fields are the existing rationale, alternatives and followUp
// columns. Every type that names one of those keys stores it in that column
// too, so changing type keeps shared text (FR-15) and search keeps working;
// the other keys live in Decision.templateFields.

export const DECISION_TYPES = ["GENERAL", "ADR", "RFC", "PRODUCT", "POLICY", "INCIDENT"] as const;
export type DecisionType = (typeof DECISION_TYPES)[number];

export const DECISION_TYPE_LABELS: Record<DecisionType, string> = {
  GENERAL: "General",
  ADR: "ADR",
  RFC: "RFC",
  PRODUCT: "Product",
  POLICY: "Policy",
  INCIDENT: "Incident",
};

// Keys stored in Decision columns rather than in templateFields.
export const COLUMN_TEMPLATE_KEYS = ["rationale", "alternatives", "followUp"] as const;
export type ColumnTemplateKey = (typeof COLUMN_TEMPLATE_KEYS)[number];

export type TemplateField = { key: string; label: string; required: boolean };

const field = (key: string, label: string, required = false): TemplateField => ({ key, label, required });

export const DECISION_TEMPLATES: Record<DecisionType, readonly TemplateField[]> = {
  GENERAL: [field("rationale", "Why"), field("alternatives", "Alternatives considered"), field("followUp", "Follow-up")],
  ADR: [field("context", "Context", true), field("consequences", "Consequences"), field("alternatives", "Alternatives considered")],
  RFC: [field("summary", "Summary", true), field("motivation", "Motivation"), field("proposal", "Proposal"), field("drawbacks", "Drawbacks"), field("openQuestions", "Open questions")],
  PRODUCT: [field("problem", "Problem", true), field("bet", "The bet"), field("successMetric", "How we'll know it worked"), field("alternatives", "Alternatives considered")],
  POLICY: [field("scope", "Who and what it covers", true), field("rule", "The rule"), field("exceptions", "Exceptions")],
  INCIDENT: [field("impact", "Impact", true), field("cause", "Cause"), field("fix", "Fix"), field("prevention", "Prevention")],
};

// At most this many characters per template field (FR-14). followUp keeps
// its existing 2,000 limit.
export const TEMPLATE_FIELD_MAX = 5000;
export const FOLLOW_UP_MAX = 2000;

export function isColumnKey(key: string): key is ColumnTemplateKey {
  return (COLUMN_TEMPLATE_KEYS as readonly string[]).includes(key);
}

// The type's keys kept in templateFields (not in columns).
export function jsonTemplateKeys(type: DecisionType): string[] {
  return DECISION_TEMPLATES[type].filter((item) => !isColumnKey(item.key)).map((item) => item.key);
}

// The type's column keys, for example ["alternatives"] for ADR.
export function columnTemplateKeys(type: DecisionType): ColumnTemplateKey[] {
  return DECISION_TEMPLATES[type].map((item) => item.key).filter(isColumnKey);
}

// The one required key, or null (GENERAL marks none; its rationale is
// required at finalization, as before).
export function requiredTemplateKey(type: DecisionType): string | null {
  return DECISION_TEMPLATES[type].find((item) => item.required)?.key ?? null;
}

export type TemplateProblem = { key: string; message: string };

// Checks templateFields against a type: known keys only, at most
// TEMPLATE_FIELD_MAX characters each. Empty values are allowed here and
// dropped by normalizeTemplateFields.
export function templateFieldProblems(type: DecisionType, fields: Record<string, string> | null | undefined): TemplateProblem[] {
  if (!fields) return [];
  const allowed = new Set(jsonTemplateKeys(type));
  const problems: TemplateProblem[] = [];
  for (const [key, value] of Object.entries(fields)) {
    if (!allowed.has(key)) problems.push({ key, message: `${DECISION_TYPE_LABELS[type]} decisions have no field "${key}".` });
    else if (value.length > TEMPLATE_FIELD_MAX) problems.push({ key, message: `Keep this under ${TEMPLATE_FIELD_MAX.toLocaleString("en")} characters.` });
  }
  return problems;
}

// Trimmed values with empty ones removed, in the type's field order; null
// when nothing is left.
export function normalizeTemplateFields(type: DecisionType, fields: Record<string, string> | null | undefined): Record<string, string> | null {
  if (!fields) return null;
  const entries = jsonTemplateKeys(type)
    .map((key) => [key, fields[key]?.trim() ?? ""] as const)
    .filter(([, value]) => value.length > 0);
  return entries.length ? Object.fromEntries(entries) : null;
}

// The template values joined for search (Decision.templateText), or null.
export function templateText(type: DecisionType, fields: Record<string, string> | null | undefined): string | null {
  const normalized = normalizeTemplateFields(type, fields);
  return normalized ? Object.values(normalized).join("\n\n") : null;
}
