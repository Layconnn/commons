import type { PremiseAnswer, PublicPremiseRow } from "@repo/validators/premise";

import { premiseNumber } from "./name";
import { premiseDayText } from "./words";

// The words of the public pages (Public Premises FRD, "States and copy"). In the
// first release a person confirms every answer and nothing reads the sources
// again by itself, so nothing here says that anything is watched or checked.

/** "No longer true since 30 April 2026." */
export function standing({ answer, changedOn, seenOn }: Pick<PublicPremiseRow, "answer" | "changedOn" | "seenOn">): string {
  if (answer === "HOLDS") return "Still true.";
  if (changedOn) return `No longer true since ${premiseDayText(changedOn)}.`;
  return seenOn ? `No longer true, seen on ${premiseDayText(seenOn)}.` : "No longer true.";
}

// The statement alone would say the opposite in a tab, a search result or a shared link.
export const premiseTitle = ({ number, statement, answer }: Pick<PublicPremiseRow, "number" | "statement" | "answer">) =>
  `${premiseNumber(number)}, ${answer === "HOLDS" ? "still true" : "no longer true"}: ${statement}`;

export const facts = (count: number) => `${count} ${count === 1 ? "fact" : "facts"}`;

// The answer in the address of a filtered list.
export const ANSWER_PARAMS = { holds: "HOLDS", "no-longer": "NO_LONGER" } as const satisfies Record<string, PremiseAnswer>;
export const readAnswer = (value: string | undefined): PremiseAnswer | undefined => (value !== undefined && Object.hasOwn(ANSWER_PARAMS, value) ? ANSWER_PARAMS[value as keyof typeof ANSWER_PARAMS] : undefined);

// A new issue on the public repository, with the number and nothing about the
// person who opens it (FR-8).
export function suggestUrl(number?: number): string {
  const title = number === undefined ? "Public Premises: a fact to add or correct" : `Public Premises: a correction to ${premiseNumber(number)}`;
  const body = number === undefined ? "The fact, and the official source that says so:\n" : `What is wrong in ${premiseNumber(number)}, and the official source that says so:\n`;
  return `https://github.com/Layconnn/commons/issues/new?${new URLSearchParams({ title, body })}`;
}
