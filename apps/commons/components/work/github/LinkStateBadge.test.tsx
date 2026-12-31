import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { LinkStateBadge, PullRequestBadge } from "./LinkStateBadge";

// Link states in words (work FRD, States and copy; FR-52) and the pull
// request badge on task cards (F2.2, F9.2).
describe("LinkStateBadge", () => {
  afterEach(() => cleanup());

  it("words every state, with In review for an open pull request awaiting review", () => {
    const words = (["OPEN", "DRAFT", "MERGED", "CLOSED", "UNKNOWN"] as const).map((state) => {
      const { container } = render(<LinkStateBadge state={state} />);
      const text = container.textContent;
      cleanup();
      return text;
    });
    expect(words).toEqual(["Open", "Draft", "Merged", "Closed", "Unknown"]);
    render(<LinkStateBadge state="OPEN" reviewRequested />);
    expect(screen.getByText("In review")).toBeTruthy();
  });

  it("names the pull request for assistive technology, and shows nothing without one", () => {
    const { container } = render(<PullRequestBadge pullRequest={{ state: "MERGED", reviewRequested: false }} />);
    expect(container.textContent).toBe("Pull request:Merged");
    cleanup();
    expect(render(<PullRequestBadge pullRequest={null} />).container.textContent).toBe("");
  });
});
