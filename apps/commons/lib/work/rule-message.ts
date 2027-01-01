import { PR_TRIGGERS, triggerSubject, type RuleTrigger } from "@repo/validators/automation";

// Placeholders in a rule's notify, post and comment text (work FRD, FR-65):
// {task} is "COM-42 Add search index", {decision} is "Decision 7: Use
// Postgres for search", {pr} is "acme/api#118", and {cycle} (cycle ended) is
// "Cycle 6". A placeholder the subject has no value for reads as nothing.

export type RuleMessageValues = {
  task?: string | null;
  decision?: string | null;
  pr?: string | null;
  cycle?: string | null;
};

export const RULE_PLACEHOLDERS = ["task", "decision", "pr", "cycle"] as const;
export type RulePlaceholder = (typeof RULE_PLACEHOLDERS)[number];

// Filled text is cut here: titles and questions can be long.
export const FILLED_MESSAGE_MAX = 400;

export function fillRuleMessage(template: string, values: RuleMessageValues): string {
  const filled = template.replace(/\{(task|decision|pr|cycle)\}/g, (_match, name: RulePlaceholder) => values[name]?.trim() ?? "");
  const tidy = filled.replace(/[ \t]{2,}/g, " ").replace(/\s+([.,;:!?])/g, "$1").trim();
  return tidy.length > FILLED_MESSAGE_MAX ? `${tidy.slice(0, FILLED_MESSAGE_MAX - 1).trimEnd()}…` : tidy;
}

// The placeholders that have a value for a trigger's subject, for the builder's hint.
export function placeholdersFor(trigger: RuleTrigger): RulePlaceholder[] {
  const subject = triggerSubject(trigger);
  if (subject === "cycle") return ["cycle"];
  if (subject === "decision") return ["decision"];
  return (PR_TRIGGERS as readonly string[]).includes(trigger) ? ["task", "decision", "pr"] : ["task", "decision"];
}

// "Decision 7: Use Postgres for search", or the question alone before numbers exist.
export function decisionLabel(decision: { number: number | null; question: string }, max = 120): string {
  const question = decision.question.length > max ? `${decision.question.slice(0, max - 1).trimEnd()}…` : decision.question;
  return decision.number ? `Decision ${decision.number}: ${question}` : question;
}
