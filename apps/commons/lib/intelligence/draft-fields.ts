import { fieldsForType, type DecisionType } from "../decision-templates";

// An AI draft as the create form's fields (H6 TDD, Draft a decision; FRD
// FR-34). The type's template fields are filled the way H2 stores them: the
// type's first field holds the reasoning (Why, Context, Summary, Problem,
// Who and what it covers, Impact); alternatives, follow-ups and open
// questions go to the type's own field when it has one and otherwise follow
// the reasoning under a heading; disagreement always does (dissent is then
// recorded by the dissenters themselves, H2). Pure, so the server and the
// tests agree on every type.

export type DraftText = {
  question: string | null;
  type: DecisionType;
  outcome: string | null;
  rationale: string | null;
  alternatives: string[];
  followUps: string[];
  openQuestions: string[];
  disagreement: { who: string; why: string }[];
};

export const DRAFT_HEADINGS = {
  alternatives: "Alternatives considered",
  followUps: "Follow-ups",
  openQuestions: "Open questions",
  disagreement: "Disagreement",
} as const;

// The form's question limit (H2): the draft's 200 fit, a longer one is cut.
const QUESTION_MAX = 240;

const clean = (text: string | null | undefined) => (text ?? "").replace(/\r\n?/g, "\n").trim();

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

const bullets = (items: string[]) => items.map(clean).filter(Boolean).map((item) => `- ${item.replace(/\n+/g, " ")}`).join("\n");

const section = (heading: string, body: string) => (body ? `### ${heading}\n${body}` : "");

export function disagreementLines(items: DraftText["disagreement"]): string {
  return bullets(items.map((item) => {
    const who = clean(item.who);
    const why = clean(item.why);
    return who && why ? `${who}: ${why}` : who || why;
  }));
}

// Template values by key for the draft's type (only that type's keys).
export function draftFormFields(draft: DraftText): Record<string, string> {
  const fields = fieldsForType(draft.type);
  const keys = new Set(fields.map((item) => item.key));
  const values: Record<string, string> = {};
  const lists: [key: string, heading: string, body: string][] = [
    ["alternatives", DRAFT_HEADINGS.alternatives, bullets(draft.alternatives)],
    ["followUp", DRAFT_HEADINGS.followUps, bullets(draft.followUps)],
    ["openQuestions", DRAFT_HEADINGS.openQuestions, bullets(draft.openQuestions)],
  ];
  const appended: string[] = [];
  for (const [key, heading, body] of lists) {
    if (!body) continue;
    if (keys.has(key)) values[key] = body;
    else appended.push(section(heading, body));
  }
  appended.push(section(DRAFT_HEADINGS.disagreement, disagreementLines(draft.disagreement)));
  const reason = [clean(draft.rationale), ...appended].filter(Boolean).join("\n\n");
  const first = fields[0];
  if (first && reason) values[first.key] = reason;
  // Each field within its form limit (5,000; follow-ups 2,000).
  for (const item of fields) {
    const value = values[item.key];
    if (value) values[item.key] = cut(value, item.max);
  }
  return values;
}

// What the create form is filled with: question, outcome, type and fields.
export function draftFormValues(draft: DraftText): { question: string; outcome: string; type: DecisionType; fields: Record<string, string> } {
  return {
    question: cut(clean(draft.question).replace(/\n+/g, " "), QUESTION_MAX),
    outcome: cut(clean(draft.outcome), 5000),
    type: draft.type,
    fields: draftFormFields(draft),
  };
}
