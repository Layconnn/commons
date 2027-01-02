import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { FollowThroughNeed, followThroughHref, followThroughReason, isFollowThroughNeed, type FollowThroughNeedItem } from "./FollowThroughNeed";

const item = (overrides: Partial<FollowThroughNeedItem> = {}): FollowThroughNeedItem => ({
  id: "revisit:d1", kind: "REVISIT", workspace: { id: "w1", name: "Platform" }, title: "Use PostgreSQL",
  discussionId: null, decisionId: "d1", at: "2027-01-04T00:00:00.000Z", ...overrides,
});

describe("FollowThroughNeed", () => {
  afterEach(() => cleanup());

  it("explains why each kind is here and links to it", () => {
    expect(followThroughReason(item())).toBe("Time to revisit · due Jan 4, 2027");
    expect(followThroughReason(item({ kind: "OUTCOME_REVIEW" }))).toBe("How did it go? · outcome review due Jan 4, 2027");
    expect(followThroughReason(item({ kind: "QUESTION" }))).toBe("Your question has replies · mark one as the answer");
    expect(followThroughHref(item())).toBe("/workspace/w1/decisions/d1");
    expect(followThroughHref(item({ kind: "QUESTION", decisionId: null, discussionId: "q1", replyToCommentId: "c1" }))).toBe("/workspace/w1/discussions/q1#comment-c1");
    expect(isFollowThroughNeed({ kind: "MENTION" })).toBe(false);
    expect(isFollowThroughNeed({ kind: "OUTCOME_REVIEW" })).toBe(true);
  });

  it("renders a due revisit with its action, not by colour alone", () => {
    render(<FollowThroughNeed item={item()} />);
    expect(screen.getByRole("link", { name: "Use PostgreSQL" }).getAttribute("href")).toBe("/workspace/w1/decisions/d1");
    expect(screen.getByText("Time to revisit · due Jan 4, 2027 · Platform")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Revisit" })).toBeTruthy();
  });

  it("quotes an open question and offers to open it", () => {
    render(<FollowThroughNeed item={item({ kind: "QUESTION", title: "Storage", decisionId: null, discussionId: "q1", replyToCommentId: "c1", excerpt: "Which region?" })} />);
    expect(screen.getByText("“Which region?”")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open question" }).getAttribute("href")).toBe("/workspace/w1/discussions/q1#comment-c1");
    expect(screen.queryByText(/due/)).toBeNull();
  });
});
