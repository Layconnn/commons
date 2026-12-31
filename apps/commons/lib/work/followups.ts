import { DECISION_TEMPLATES, isColumnKey, type DecisionType } from "@repo/validators/decision-templates";
import { TASK_TITLE_MAX } from "@repo/validators/task";

// Follow-up candidates of a decision (work FRD, FR-18; F5.1). GENERAL
// decisions use their Follow-up column: every non-empty line. Other types
// have no follow-up field; their last template field that holds a list
// gives its list lines. List markers (-, *, +, 1., 1), [ ], [x]) and the
// spaces around them are removed, and each line is cut to 200 characters.

type FollowUpSource = {
  type: DecisionType;
  followUp?: string | null;
  rationale?: string | null;
  alternatives?: string | null;
  templateFields?: unknown;
};

const BULLET = /^\s*(?:[-*+]|\d{1,3}[.)])\s+/;
const CHECKBOX = /^\s*\[(?: |x|X)\]\s*/;

function isListLine(line: string): boolean {
  return BULLET.test(line) || CHECKBOX.test(line);
}

// One line without its markers: "- [x] Ship it" -> "Ship it".
export function stripMarkers(line: string): string {
  let text = line.trim();
  for (let i = 0; i < 2; i += 1) text = text.replace(BULLET, "").replace(CHECKBOX, "");
  return text.trim();
}

// The text compared against existing follow-up tasks (FR-18): markers
// removed, spaces collapsed, lower case, cut like a title.
export function normalizeLine(line: string): string {
  return stripMarkers(line).replace(/\s+/g, " ").toLowerCase().slice(0, TASK_TITLE_MAX).trim();
}

function cut(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > TASK_TITLE_MAX ? clean.slice(0, TASK_TITLE_MAX).trimEnd() : clean;
}

function linesOf(text: string, onlyList: boolean): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || (onlyList && !isListLine(raw))) continue;
    const line = cut(stripMarkers(raw));
    const key = normalizeLine(line);
    if (!line || seen.has(key)) continue;
    seen.add(key);
    lines.push(line);
  }
  return lines;
}

export function followUpLines(decision: FollowUpSource): string[] {
  if (decision.type === "GENERAL") return linesOf(decision.followUp ?? "", false);
  const stored = decision.templateFields && typeof decision.templateFields === "object" && !Array.isArray(decision.templateFields)
    ? decision.templateFields as Record<string, unknown>
    : {};
  const fields = DECISION_TEMPLATES[decision.type];
  for (let index = fields.length - 1; index >= 0; index -= 1) {
    const key = fields[index]!.key;
    const value = isColumnKey(key) ? decision[key] : stored[key];
    if (typeof value !== "string" || !value.trim()) continue;
    const lines = linesOf(value, true);
    if (lines.length) return lines;
  }
  return [];
}
