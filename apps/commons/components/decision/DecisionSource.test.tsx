import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { DecisionSource } from "@/components/decision/DecisionSource";

describe("DecisionSource", () => {
  afterEach(() => cleanup());

  it("quotes the comment with its author and links back to it (FR-1, FR-2)", () => {
    render(<DecisionSource workspaceId="w1" discussionId="d1" source={{ quote: "Ship on Tuesday", comment: { id: "c1", createdAt: "2026-12-20T10:00:00.000Z", authorLabel: "Maya Chen" } }} />);
    const section = screen.getByRole("region", { name: "Source" });
    expect(section.textContent).toContain("From a comment by Maya Chen · Dec 20, 2026");
    expect(section.querySelector("blockquote")!.textContent).toBe("Ship on Tuesday");
    expect(screen.getByRole("link", { name: "View the comment" }).getAttribute("href")).toBe("/workspace/w1/discussions/d1#comment-c1");
  });

  it("keeps the quote when the comment was deleted (FR-3)", () => {
    render(<DecisionSource workspaceId="w1" discussionId="d1" source={{ quote: "Ship on Tuesday", comment: null }} />);
    expect(screen.getByText(/The comment was deleted/)).toBeTruthy();
    expect(screen.getByText("Ship on Tuesday")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("shows nothing for a decision that was not promoted from a comment", () => {
    const view = render(<DecisionSource workspaceId="w1" discussionId="d1" source={null} />);
    expect(view.container.innerHTML).toBe("");
  });
});
