import type { DraftSourceKind } from "@repo/validators/intelligence";
import { DECISION_TEMPLATES, DECISION_TYPE_LABELS, DECISION_TYPES } from "@repo/validators/decision";

import { sourcesBlock } from "../../ai/prompt";
import type { Source } from "../../ai/sources";

// Draft a decision: the feature's instructions (H6 TDD, Draft a decision;
// FRD F5, FR-33). After SYSTEM_RULES (server/ai/prompt.ts): quote people
// faithfully, never invent agreement, leave a field empty when the record
// does not support it. The sources stay inside their data blocks.

const WHAT: Record<DraftSourceKind, string> = {
  discussion: "a discussion and its replies, oldest first",
  message: "a channel message, its thread replies and the messages around it, oldest first",
  page: "the blocks of a page, in order",
  selection: "blocks a member selected in a page, in order",
};

// One line per type, so the suggested type follows what the record is about.
const TYPES = DECISION_TYPES.map((type) => `${type} (${DECISION_TYPE_LABELS[type]}): ${DECISION_TEMPLATES[type].map((field) => field.label).join(", ")}`).join("\n");

export const DRAFT_SYSTEM = [
  "Draft a decision record from the sources for a member to check and edit before proposing it.",
  "question: the decision to make, as one question of at most 200 characters.",
  "type: the decision type that fits best, one of these (with the fields each type records):",
  TYPES,
  "Use GENERAL unless another type clearly fits.",
  "outcome: the outcome the sources propose or agree on, at most 1,000 characters. If people did not converge, leave it empty.",
  "rationale: why, in the words of the sources, at most 2,000 characters.",
  "alternatives: options that were considered and not chosen. followUps: actions people said should happen next. openQuestions: questions still unanswered. At most 8 items each, at most 200 characters each.",
  "disagreement: each person who disagreed with the proposed outcome (who: their name as the source shows it) and why, at most 300 characters. At most 5.",
  "Quote and paraphrase people faithfully. Never invent agreement, a decision, a person or a reason. Do not count silence as agreement.",
  "Leave a field null or a list empty when the sources do not support it.",
].join("\n");

export function draftPrompt(kind: DraftSourceKind, sources: Source[]): string {
  return `The sources are ${WHAT[kind]}.\n\n${sourcesBlock(sources)}`;
}

// The elements that must cite (server/ai/citations.ts).
export const DRAFT_CITED = ["question", "outcome", "rationale", "alternatives[]", "followUps[]", "openQuestions[]", "disagreement[]"];
