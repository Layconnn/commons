import { describe, expect, it } from "vitest";

import type { DecisionCard, PageDecisionItem } from "@repo/validators/page";
import { batchFor, EMBED_BATCH, registerDecision, registeredDecisions } from "./useDecisionCards";
import {
  decisionCountLine,
  pageBlockHref,
  pageProposeHref,
  proposalQuote,
  questionFromPageQuote,
  readPagePromotion,
  reviewProgress,
} from "./decisionCopy";

const pageId = "cpage000000000000000000001";
const workspaceId = "cwork000000000000000000001";

const card = (id: string, status: DecisionCard["status"]): DecisionCard => ({
  id, state: "ok", type: "GENERAL", question: `Question ${id}`, status, outcome: null, owner: null, reviews: null, revisitAt: null, supersededBy: null,
});
const item = (id: string, status: DecisionCard["status"]): PageDecisionItem => ({ decision: card(id, status), sourced: true, embedded: false });

describe("decisions in pages copy", () => {
  it("counts decisions and how many are decided (F7, step 4)", () => {
    expect(decisionCountLine([item("a", "DECIDED"), item("b", "PROPOSED"), item("c", "SUPERSEDED")])).toBe("3 decisions · 1 decided");
    expect(decisionCountLine([item("a", "PROPOSED")])).toBe("1 decision · 0 decided");
  });

  it("words review progress and leaves it out without reviewers", () => {
    expect(reviewProgress({ approved: 2, requested: 3 })).toBe("2 of 3 approved");
    expect(reviewProgress(null)).toBeNull();
    expect(reviewProgress({ approved: 0, requested: 0 })).toBeNull();
  });

  it("keeps a selection of 1 to 1,000 characters and cuts a whole block to fit (FR-30)", () => {
    expect(proposalQuote("  We   ship\n\n on Friday ", "selection")).toBe("We ship\non Friday");
    expect(proposalQuote("   ", "selection")).toBeNull();
    expect(proposalQuote("x".repeat(1000), "selection")).toHaveLength(1000);
    expect(proposalQuote("x".repeat(1001), "selection")).toBeNull();
    const cut = proposalQuote("x".repeat(1500), "block")!;
    expect(cut).toHaveLength(1000);
    expect(cut.endsWith("…")).toBe(true);
  });

  it("suggests the quote's first line as the question, up to 240 characters", () => {
    expect(questionFromPageQuote("\n  Ship on Friday?\nBecause")).toBe("Ship on Friday?");
    const long = questionFromPageQuote("y".repeat(300));
    expect(long).toHaveLength(240);
    expect(long.endsWith("…")).toBe(true);
  });

  it("round-trips the proposal address and refuses malformed ones", () => {
    const href = pageProposeHref(workspaceId, pageId, "bAbC123xyz_", "We ship & celebrate");
    expect(href.startsWith(`/workspace/${workspaceId}/pages/${pageId}?`)).toBe(true);
    const params = new URL(href, "http://x").searchParams;
    expect(readPagePromotion(params)).toEqual({ pageId, blockId: "bAbC123xyz_", quote: "We ship & celebrate" });
    expect(readPagePromotion(new URLSearchParams({ fromPage: "nope", block: "b1", quote: "x" }))).toBeNull();
    expect(readPagePromotion(new URLSearchParams({ fromPage: pageId, block: "b 1", quote: "x" }))).toBeNull();
    expect(readPagePromotion(new URLSearchParams({ fromPage: pageId, block: "b1", quote: " " }))).toBeNull();
    expect(readPagePromotion(new URLSearchParams({ fromPage: pageId, block: "b1", quote: "z".repeat(1001) }))).toBeNull();
    expect(readPagePromotion(null)).toBeNull();
  });

  it("links to a block on a page", () => {
    expect(pageBlockHref(workspaceId, pageId, "b1")).toBe(`/workspace/${workspaceId}/pages/${pageId}#b-b1`);
    expect(pageBlockHref(workspaceId, pageId, null)).toBe(`/workspace/${workspaceId}/pages/${pageId}`);
  });
});

describe("decision card batching", () => {
  it("asks once per page for every registered decision, counting repeats", () => {
    const page = "cpage-batching";
    const offA = registerDecision(page, "b");
    const offB = registerDecision(page, "a");
    const offA2 = registerDecision(page, "b");
    expect(registeredDecisions(page)).toEqual(["a", "b"]);
    offA();
    expect(registeredDecisions(page)).toEqual(["a", "b"]);
    offA2();
    expect(registeredDecisions(page)).toEqual(["a"]);
    offB();
    expect(registeredDecisions(page)).toEqual([]);
  });

  it("splits more than 100 decisions into batches of 100", () => {
    const ids = Array.from({ length: 230 }, (_, index) => `d${String(index).padStart(3, "0")}`);
    expect(batchFor(ids, "d005")).toHaveLength(EMBED_BATCH);
    expect(batchFor(ids, "d150")[0]).toBe("d100");
    expect(batchFor(ids, "d229")).toHaveLength(30);
    expect(batchFor(ids, "missing")).toEqual([]);
  });
});
