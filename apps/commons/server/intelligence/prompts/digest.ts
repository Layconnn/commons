import { memberText, sourcesBlock } from "../../ai/prompt";
import type { Source } from "../../ai/sources";

// The digest brief's instructions (H6 TDD, Features, row 7; FRD FR-43). They
// follow SYSTEM_RULES in server/ai/prompt.ts; the sources are what changed
// in the workspace in the last 24 hours, in content every member can read.

export const DIGEST_SYSTEM = [
  "Write the \"In brief\" part of a team's daily email: what mattered in their workspace in the last day.",
  "Write at most four sentences, each under 240 characters, most important first: decisions made or proposed, then busy discussions and channels, then page changes.",
  "Each sentence says what happened and why it matters, in plain words, and cites the sources it comes from.",
  "Name people only as the sources name them. Do not repeat the workspace name, greet, or add a closing line.",
  "If nothing in the sources is worth a sentence, return no sentences.",
].join("\n");

// The workspace name is member-written, so it goes in as data too.
export function digestPrompt(workspaceName: string, day: string) {
  return (sources: Source[]) => `${memberText("Workspace", workspaceName)}\n\nDay (UTC): ${day}\n\n${sourcesBlock(sources)}`;
}
