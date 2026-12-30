import {
  CONFIDENCE_LABELS,
  DECISION_TYPE_LABELS,
  REVERSIBILITY_LABELS,
  type DecisionConfidence,
  type DecisionReversibility,
  type DecisionType,
} from "@repo/validators/decision";
import { fieldsForType, templateValues } from "@/lib/decision-templates";
import { readMatrix, summarizeMatrix } from "@/lib/options-matrix";
import { formatDay } from "./decisionDates";

// What a decision revision recorded, and what changed from the one before
// (signature depth FRD, FR-42). Revisions are full snapshots, so a change is
// any recorded value that differs between two neighbours.

export type RevisionSnapshot = {
  question: string;
  outcome: string | null;
  rationale: string | null;
  alternatives: string | null;
  followUp: string | null;
  type?: DecisionType | null;
  templateFields?: unknown;
  optionsMatrix?: unknown;
  confidence?: DecisionConfidence | null;
  reversibility?: DecisionReversibility | null;
  ownerId?: string | null;
  ownerLabel?: string | null;
  assumptions?: unknown;
  revisitAt?: Date | string | null;
  outcomeReviewAt?: Date | string | null;
};

type Assumption = { text: string; state: "HOLDING" | "FAILED"; note?: string | null };

function readAssumptions(value: unknown): Assumption[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is Assumption => Boolean(item) && typeof item === "object" && typeof (item as Assumption).text === "string");
}

const day = (value: Date | string | null | undefined) => (value ? new Date(value).toISOString().slice(0, 10) : null);

// The recorded content as label and text pairs, in reading order.
export function revisionEntries(revision: RevisionSnapshot): Array<{ label: string; value: string }> {
  const type = revision.type ?? "GENERAL";
  const values = templateValues({ ...revision, type });
  const entries: Array<{ label: string; value: string }> = [
    { label: "Type", value: DECISION_TYPE_LABELS[type] },
    { label: "Question", value: revision.question },
    { label: "Outcome", value: revision.outcome || "Not recorded" },
    ...fieldsForType(type).map((item) => ({ label: item.label, value: values[item.key] ?? "Not recorded" })),
  ];
  const matrix = readMatrix(revision.optionsMatrix);
  if (matrix) {
    const summary = summarizeMatrix(matrix);
    const chosen = summary.ranked.find((option) => option.id === summary.chosenOptionId);
    entries.push({
      label: "Options matrix",
      value: `${summary.ranked.map((option) => `${option.label}: ${option.total}`).join(", ")}${chosen ? `. Chosen: ${chosen.label}` : ""}`,
    });
  }
  if (revision.confidence) entries.push({ label: "Confidence", value: CONFIDENCE_LABELS[revision.confidence] });
  if (revision.reversibility) entries.push({ label: "Reversibility", value: REVERSIBILITY_LABELS[revision.reversibility] });
  if (revision.ownerLabel !== undefined) entries.push({ label: "Owner", value: revision.ownerLabel ?? "No owner" });
  const assumptions = readAssumptions(revision.assumptions);
  if (assumptions.length) entries.push({ label: "Assumptions", value: assumptions.map((item) => `${item.state === "FAILED" ? "Failed" : "Holds"}: ${item.text}`).join("\n") });
  if (revision.revisitAt) entries.push({ label: "Revisit date", value: formatDay(revision.revisitAt) });
  if (revision.outcomeReviewAt) entries.push({ label: "Outcome review date", value: formatDay(revision.outcomeReviewAt) });
  return entries;
}

// The names of what changed between two neighbouring revisions.
export function revisionChanges(previous: RevisionSnapshot | undefined, current: RevisionSnapshot): string[] {
  if (!previous) return [];
  const changes: string[] = [];
  const before = previous.type ?? "GENERAL";
  const after = current.type ?? "GENERAL";
  if (before !== after) changes.push("Type");
  if (previous.question !== current.question) changes.push("Question");
  if ((previous.outcome ?? null) !== (current.outcome ?? null)) changes.push("Outcome");
  const oldValues = templateValues({ ...previous, type: before });
  const newValues = templateValues({ ...current, type: after });
  for (const item of fieldsForType(after)) {
    if ((oldValues[item.key] ?? "") !== (newValues[item.key] ?? "")) changes.push(item.label);
  }
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  if (!same(previous.optionsMatrix, current.optionsMatrix)) changes.push("Options matrix");
  if ((previous.confidence ?? null) !== (current.confidence ?? null)) changes.push("Confidence");
  if ((previous.reversibility ?? null) !== (current.reversibility ?? null)) changes.push("Reversibility");
  if ((previous.ownerId ?? null) !== (current.ownerId ?? null)) changes.push("Owner");
  if (!same(readAssumptions(previous.assumptions), readAssumptions(current.assumptions))) changes.push("Assumptions");
  if (day(previous.revisitAt) !== day(current.revisitAt)) changes.push("Revisit date");
  if (day(previous.outcomeReviewAt) !== day(current.outcomeReviewAt)) changes.push("Outcome review date");
  return changes;
}
