import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ data: undefined as undefined | { questions: Array<Record<string, unknown>>; promotions: unknown[] } }));
vi.mock("@/hooks/useQuestions", () => ({ useDiscussionQuestions: () => ({ data: mocks.data }) }));

import { OpenQuestions } from "@/components/discussion/OpenQuestions";

const question = (commentId: string, overrides: Record<string, unknown> = {}) => ({
  commentId, askerId: "user-1", askerLabel: "Maya Chen", excerpt: "Should we ship on Friday?", answer: null, answeredAt: null, canAnswer: false, canReopen: false, ...overrides,
});

describe("OpenQuestions", () => {
  afterEach(() => { cleanup(); mocks.data = undefined; document.body.innerHTML = ""; });

  it("is hidden while loading and when every question is answered (FRD, Empty states)", () => {
    const view = render(<OpenQuestions workspaceId="w" discussionId="d" />);
    expect(view.container.innerHTML).toBe("");
    mocks.data = { questions: [question("c1", { answer: { kind: "comment", commentId: "c2" }, answeredAt: new Date() })], promotions: [] };
    view.rerender(<OpenQuestions workspaceId="w" discussionId="d" />);
    expect(view.container.innerHTML).toBe("");
  });

  it("lists open questions with who asked, linking to each reply", () => {
    mocks.data = { questions: [question("c1"), question("c3", { excerpt: "Who owns the rollback?", askerLabel: "Lina" }), question("c4", { answer: { kind: "decision", decision: null }, answeredAt: new Date() })], promotions: [] };
    render(<OpenQuestions workspaceId="w" discussionId="d" />);
    const strip = screen.getByRole("region", { name: "Open questions · 2" });
    const links = within(strip).getAllByRole("link");
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["Should we ship on Friday?asked by Maya Chen", "#comment-c1"],
      ["Who owns the rollback?asked by Lina", "#comment-c3"],
    ]);
  });

  it("moves focus to a reply already on the page", () => {
    mocks.data = { questions: [question("c1")], promotions: [] };
    const reply = document.createElement("li");
    reply.id = "comment-c1";
    reply.innerHTML = "<article tabindex='-1'>Reply</article>";
    document.body.appendChild(reply);
    render(<OpenQuestions workspaceId="w" discussionId="d" />);
    fireEvent.click(screen.getByRole("link"));
    expect(document.activeElement).toBe(reply.querySelector("article"));
  });
});
