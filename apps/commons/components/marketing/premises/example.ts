import type { PublicPremiseFact } from "@repo/validators/premise";

// Which published fact the landing page's example is about, and the words
// Commons shows about it (Public Premises FRD, "States and copy": "Notice,
// ended"). Nothing published that fits means no example.

// Node 20, the example in the arch redesign TDD.
const FIRST_CHOICE = 60;

/** "Node 20 gets security fixes" becomes "Node 20 no longer gets security fixes". */
export function noLonger(statement: string): string | null {
  const parts = /^(.+?) (is|gets|has) (.+)$/.exec(statement);
  if (!parts) return null;
  const [, subject, verb, rest] = parts;
  // "gets updates and fixes", said of something that gets neither.
  return `${subject} ${verb === "is" ? "is no longer" : `no longer ${verb}`} ${rest!.replaceAll(" and ", " or ")}`;
}

export type Example = { fact: PublicPremiseFact; headline: string; stoppedOn: Date };

export function exampleFrom(facts: PublicPremiseFact[]): Example | null {
  const fitting = facts.flatMap((fact): Example[] => {
    const headline = noLonger(fact.statement);
    return fact.answer === "NO_LONGER" && fact.kind === "END_OF_SUPPORT" && fact.changedOn && headline ? [{ fact, headline, stoppedOn: fact.changedOn }] : [];
  });
  return fitting.find(({ fact }) => fact.number === FIRST_CHOICE) ?? fitting[0] ?? null;
}
