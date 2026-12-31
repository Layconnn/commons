import type { DecisionCard, PageDecisionItem } from "@repo/validators/page";

// Words and addresses for decisions in pages (knowledge FRD, F7, F8, FR-27 to
// FR-33), shared by the embed, the chip, the lists and the proposal form.

// The quote a proposal keeps (FR-30) and the question it suggests (H2 FR-2).
export const PAGE_QUOTE_MAX = 1000;
export const PAGE_QUESTION_MAX = 240;
const ID = /^c[a-z0-9]{8,}$/;
const BLOCK_ID = /^[A-Za-z0-9_-]{1,64}$/;

// "3 decisions · 1 decided" (F7, step 4).
export function decisionCountLine(items: readonly PageDecisionItem[]): string {
  const decided = items.filter((item) => item.decision.status === "DECIDED").length;
  return `${items.length} ${items.length === 1 ? "decision" : "decisions"} · ${decided} decided`;
}

// "2 of 3 approved" (F7, step 1), or null without reviewers.
export function reviewProgress(reviews: DecisionCard["reviews"]): string | null {
  if (!reviews || reviews.requested <= 0) return null;
  return `${reviews.approved} of ${reviews.requested} approved`;
}

// Whitespace folded the way the page shows it, line breaks kept.
export const cleanQuote = (text: string) => text.replace(/[ \t ]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();

// A selection longer than this cannot be proposed (FR-30: 1 to 1,000
// characters); a whole block from its handle is cut to fit instead.
export function proposalQuote(text: string, from: "selection" | "block"): string | null {
  const quote = cleanQuote(text);
  if (!quote) return null;
  if (quote.length <= PAGE_QUOTE_MAX) return quote;
  return from === "block" ? `${quote.slice(0, PAGE_QUOTE_MAX - 1).trimEnd()}…` : null;
}

// The question a quote suggests: its first line, cut to 240 characters (F7, step 2).
export function questionFromPageQuote(quote: string): string {
  const line = quote.split("\n").map((part) => part.trim()).find(Boolean) ?? "";
  return line.length > PAGE_QUESTION_MAX ? `${line.slice(0, PAGE_QUESTION_MAX - 1).trimEnd()}…` : line;
}

export type PagePromotion = { pageId: string; blockId: string; quote: string };

// The proposal form over the page, with the source in the address so a
// reload keeps it (the same pattern as promoting a comment or a message).
export function pageProposeHref(workspaceId: string, pageId: string, blockId: string, quote: string): string {
  const params = new URLSearchParams({ fromPage: pageId, block: blockId, quote });
  return `/workspace/${workspaceId}/pages/${pageId}?${params.toString()}`;
}

// The address's source, or null when missing or malformed.
export function readPagePromotion(params: Pick<URLSearchParams, "get"> | null): PagePromotion | null {
  const pageId = params?.get("fromPage");
  const blockId = params?.get("block");
  const quote = cleanQuote(params?.get("quote") ?? "");
  if (!pageId || !ID.test(pageId) || !blockId || !BLOCK_ID.test(blockId)) return null;
  if (!quote || quote.length > PAGE_QUOTE_MAX) return null;
  return { pageId, blockId, quote };
}

// A page link that lands on one block (the editor gives blocks the id "b-<blockId>").
export function pageBlockHref(workspaceId: string, pageId: string, blockId?: string | null): string {
  return `/workspace/${workspaceId}/pages/${pageId}${blockId ? `#b-${blockId}` : ""}`;
}
