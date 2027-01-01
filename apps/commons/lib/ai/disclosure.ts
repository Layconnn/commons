import type { AiTerms } from "@repo/validators/intelligence";

// What a manager reads before turning AI on (H6 FRD, F1.2, FR-2, FR-3): what
// AI does in Commons, what is sent, to whom and under which terms. The terms
// part follows the server's current terms (AI_DATA_TERMS), so accepting new
// terms always shows the text that applies.

export type DisclosureSection = { title: string; text: string };

const WHAT_IT_DOES = "Catch me up, Ask, Draft a decision, duplicate and contradiction checks on decisions, and the \"In brief\" summary in the daily digest. Every answer cites the items it came from.";

const WHAT_IS_SENT: Record<AiTerms, string> = {
  free: "Only content the person asking can read. On this server's current terms, never private channels, direct messages or private pages.",
  paid: "Only content the person asking can read, including private channels, direct messages and private pages they take part in.",
};

const TERMS: Record<AiTerms, string> = {
  free: "On Google's free tier, Google may use what is sent to improve its products, and people at Google may read it. Commons never trains on your data and keeps no record of what was asked.",
  paid: "Google doesn't use what is sent to improve its products. Commons never trains on your data and keeps no record of what was asked.",
};

export function disclosureSections(terms: AiTerms): DisclosureSection[] {
  return [
    { title: "What AI does", text: WHAT_IT_DOES },
    { title: "What is sent", text: WHAT_IS_SENT[terms] },
    { title: "To whom", text: "Google's Gemini API." },
    { title: "Under which terms", text: TERMS[terms] },
  ];
}

// The same text as plain lines (intelligence.settings sends these).
export function disclosureLines(terms: AiTerms): string[] {
  return disclosureSections(terms).map((section) => `${section.title}: ${section.text}`);
}

export const acknowledgement = (workspaceName: string) => `I understand and want to use AI in ${workspaceName}`;
