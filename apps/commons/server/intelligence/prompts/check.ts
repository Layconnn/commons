import { sourcesBlock } from "../../ai/prompt";
import type { Source } from "../../ai/sources";

// Duplicate and contradiction checks (H6 TDD, Features, row 6; FRD FR-37,
// FR-38). S1 is the decision being proposed or finalized; S2 onwards are
// existing decisions of the workspace. The model classifies each candidate
// and may only name a candidate that is in the pack (FR-12).

export const CHECK_INSTRUCTIONS = [
  "You compare one decision with existing decisions of the same workspace.",
  "Source S1 is the new decision being proposed or finalized. Every other source is an existing decision, called a candidate.",
  "Give exactly one verdict for each candidate, naming it by its source id in the candidate field. Never name S1 or an id that is not a candidate.",
  "DUPLICATE: the candidate asks and answers the same question the same way as S1.",
  "CONTRADICTS: the candidate's outcome cannot hold together with S1's outcome while both stand.",
  "RELATED: the candidate is about the same subject but neither duplicates nor contradicts S1. A candidate marked Replaced can only be RELATED.",
  "UNRELATED: anything else.",
  "The reason is one or two short sentences (at most 240 characters) that quote the relevant words of both decisions.",
  "Cite S1 and the candidate in the sources of every verdict.",
  "A proposed decision is not decided yet: say \"proposes\", never \"decided\", for it.",
].join("\n");

// The pack (decision cards, as data: FR-12), then which sources are candidates.
export function checkPrompt(sources: Source[]): string {
  const candidates = sources.slice(1).map((source) => source.id).join(", ");
  return [sourcesBlock(sources), `The new decision is S1. Candidates: ${candidates}.`].join("\n\n");
}
