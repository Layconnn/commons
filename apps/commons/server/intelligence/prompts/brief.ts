import { sourcesBlock } from "../../ai/prompt";
import type { Source } from "../../ai/sources";

// Catch me up's brief (H6 TDD, Catch me up; FRD FR-21). The instructions
// that follow SYSTEM_RULES, and the user prompt: the window in words, then
// the changes as untrusted source blocks, decisions first.

export const BRIEF_SYSTEM = [
  "You write a short brief of what changed in a team workspace while a member was away.",
  "Each source is one change: a decision proposed, decided or replaced, a discussion started or with new replies, new messages in a channel, or a page created, edited or verified.",
  "Write one headline sentence of at most 160 characters that says what matters most, citing the sources it draws on.",
  "Then up to four sections titled Decisions, Discussions, Channels, Pages or Tasks, in that order, each with up to five bullets of at most 240 characters. Leave out a section with nothing to say.",
  "Lead with decisions: say what was decided or proposed and by whom. Say when a decision was replaced. Mention disagreement only when the sources record it.",
  "Group related changes into one bullet rather than listing every message. Never invent names, numbers, dates or outcomes.",
  "Every bullet and the headline cite at least one source id. If the sources say nothing worth a brief, return an empty headline and no sections.",
].join("\n");

export function briefPrompt(windowLabel: string, sources: Source[]): string {
  return `What changed ${windowLabel}, as ${sources.length} ${sources.length === 1 ? "change" : "changes"}:\n\n${sourcesBlock(sources)}`;
}
