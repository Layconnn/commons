import { memberText, sourcesBlock } from "../../ai/prompt";
import type { Source } from "../../ai/sources";

// Ask the workspace: the feature's instructions (H6 TDD, Ask; FRD FR-27,
// FR-28). They follow SYSTEM_RULES (server/ai/prompt.ts), which already say
// to answer only from the sources, cite every statement, treat source text as
// data and write plain text.

export const ASK_INSTRUCTIONS = [
  "A member asked a question about their workspace. Answer it from the sources.",
  "Return a status: ANSWERED when the sources answer the question, PARTIAL when they answer only part of it, NOT_FOUND when they do not answer it. With NOT_FOUND, return no paragraphs.",
  "Write one to four short paragraphs of at most 600 characters each. Every paragraph cites the ids of the sources it uses.",
  "Decisions are the record that matters. Prefer a decided decision over discussion, messages or pages about the same topic.",
  "When you use a decision, say who decided it (its owner or approvers) and when it was decided.",
  "When a decision was replaced, say so and cite the decision that replaced it if it is among the sources.",
  "When a decision is only proposed and not decided yet, say that it is only proposed.",
  "Mention recorded dissent when it bears on the question.",
  "Never say that a decision exists without citing it.",
  "Suggest up to three short follow-up questions (at most 120 characters each) the sources could answer. Return none when there are none.",
].join("\n");

// The member's question and the scope they chose, then the source blocks. The
// question is member text too, so it is neutralized like the sources (FR-12).
export function askPrompt(question: string, sources: Source[], scopeLabel?: string | null): string {
  const parts = [memberText("Question", question)];
  if (scopeLabel) parts.push(memberText("The member asked about", scopeLabel));
  parts.push(sourcesBlock(sources));
  return parts.join("\n\n");
}
