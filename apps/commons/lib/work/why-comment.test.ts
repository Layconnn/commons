import { describe, expect, it } from "vitest";

import { escapeGitHubText, WHY_COMMENT_UNLINKED, whyCommentBody, whyCommentQualifies, type WhyCommentEntry } from "./why-comment";

// The "Why is this here?" comment (work FRD, F14.4, FR-59): the FRD's
// sentence for one link, a list for several, the unlinked text, and nothing
// beyond keys, titles, decision numbers, questions and statuses, escaped so
// it cannot mention, link or format anything on GitHub.

const origin = "https://commons.example";
const workspaceId = "cws1";
const decision = { id: "cdec7", number: 7, question: "Use Postgres for search", status: "DECIDED" as const };

describe("whyCommentBody", () => {
  it("reads as the FRD's sentence for one task with a decision", () => {
    const body = whyCommentBody({ origin, workspaceId, entries: [{ kind: "task", key: "COM-42", title: "Add search index", decision }] });
    expect(body).toBe("**Why is this here?** This pull request delivers COM-42 Add search index, for decision 7 \"Use Postgres for search\" (Decided). Open in Commons → https://commons.example/workspace/cws1/tasks/COM-42");
  });

  it("names a decision linked directly", () => {
    const body = whyCommentBody({ origin, workspaceId, entries: [{ kind: "decision", decision: { ...decision, status: "PROPOSED" } }] });
    expect(body).toBe("**Why is this here?** This pull request is part of decision 7 \"Use Postgres for search\" (Proposal). Open in Commons → https://commons.example/workspace/cws1/decisions/cdec7");
  });

  it("lists several links, each with its own Commons link, and a task without a decision by key and title only", () => {
    const entries: WhyCommentEntry[] = [
      { kind: "task", key: "COM-42", title: "Add search index", decision },
      { kind: "task", key: "COM-43", title: "Tidy logs", decision: null },
      { kind: "decision", decision: { id: "cdec9", number: 9, question: "Drop Elastic", status: "SUPERSEDED" } },
    ];
    expect(whyCommentBody({ origin, workspaceId, entries }).split("\n")).toEqual([
      "**Why is this here?** This pull request delivers:",
      "",
      "- COM-42 Add search index, for decision 7 \"Use Postgres for search\" (Decided) · [Open in Commons](https://commons.example/workspace/cws1/tasks/COM-42)",
      "- COM-43 Tidy logs · [Open in Commons](https://commons.example/workspace/cws1/tasks/COM-43)",
      "- Decision 9 \"Drop Elastic\" (Replaced) · [Open in Commons](https://commons.example/workspace/cws1/decisions/cdec9)",
    ]);
  });

  it("says the pull request is no longer linked when nothing is", () => {
    expect(whyCommentBody({ origin, workspaceId, entries: [] })).toBe(WHY_COMMENT_UNLINKED);
    expect(WHY_COMMENT_UNLINKED).toBe("**Why is this here?** This pull request is no longer linked to Commons.");
  });

  it("never mentions, links or formats from Commons text", () => {
    const body = whyCommentBody({
      origin, workspaceId,
      entries: [{ kind: "task", key: "COM-1", title: "Ask @maya about [this](https://evil.test) <b>now</b> #12", decision: { ...decision, question: "Use `eval`? *Yes*" } }],
    });
    expect(body).not.toMatch(/@maya/);
    expect(body).not.toMatch(/(?<!\\)\[this\]/);
    expect(body).not.toContain("<b>");
    expect(body).not.toMatch(/#12/);
    expect(body).toContain("\\`eval\\`");
    expect(body).toContain("\\*Yes\\*");
  });

  it("keeps titles on one line and short", () => {
    const text = escapeGitHubText(`Line one\nline two ${"x".repeat(300)}`);
    expect(text).not.toContain("\n");
    expect(text.length).toBeLessThanOrEqual(121);
    expect(text.endsWith("…")).toBe(true);
  });
});

describe("whyCommentQualifies", () => {
  it("needs a task with a decision, or a decision", () => {
    expect(whyCommentQualifies([])).toBe(false);
    expect(whyCommentQualifies([{ kind: "task", key: "COM-1", title: "A", decision: null }])).toBe(false);
    expect(whyCommentQualifies([{ kind: "task", key: "COM-1", title: "A", decision }])).toBe(true);
    expect(whyCommentQualifies([{ kind: "decision", decision }])).toBe(true);
  });
});
