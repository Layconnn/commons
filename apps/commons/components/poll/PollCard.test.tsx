import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";

const mocks = vi.hoisted(() => ({
  data: null as unknown,
  error: null as unknown,
  vote: vi.fn(),
  close: vi.fn(),
  voteState: { isPending: false, variables: undefined as unknown, error: null as unknown },
}));

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/hooks/usePoll", () => ({
  usePoll: () => ({ data: mocks.data, error: mocks.error, refetch: vi.fn() }),
  usePollActions: () => ({
    vote: { mutate: mocks.vote, ...mocks.voteState },
    close: { mutate: mocks.close, isPending: false, error: null },
  }),
}));
vi.mock("./ConvertPollDialog", () => ({ ConvertPollDialog: ({ privateSource }: { privateSource: boolean }) => <div role="dialog" aria-label="Convert to a decision">{privateSource ? "private" : "public"}</div> }));

import { closesText, PollCard, votersText } from "./PollCard";

const ws = "c000000000000000000000001", pollId = "c000000000000000000000002";
const option = (position: number, label: string, overrides: Record<string, unknown> = {}) => ({ id: `o${position}`, position, label, votes: 0, percent: 0, mine: false, voters: [], ...overrides });
const view = (overrides: Record<string, unknown> = {}) => ({
  id: pollId, workspaceId: ws, conversationId: "c000000000000000000000003", messageId: "c000000000000000000000004", discussionId: null, commentId: null,
  question: "Ship on Friday?", multiple: false, anonymous: false, closesAt: null, closedAt: null, closedByLabel: null,
  createdById: "ada", createdByLabel: "Ada", voterCount: 3,
  options: [option(0, "Yes", { votes: 2, percent: 67, mine: true, voters: [{ id: "ada", label: "Ada Lovelace" }, { id: "sam", label: "Sam Okoro" }] }), option(1, "No", { votes: 1, percent: 33, voters: [{ id: "lin", label: "Lin" }] })],
  convertedTo: null, can: { vote: true, close: true, convert: true }, ...overrides,
});

describe("PollCard", () => {
  beforeEach(() => {
    mocks.data = view(); mocks.error = null; mocks.vote.mockReset(); mocks.close.mockReset();
    mocks.voteState = { isPending: false, variables: undefined, error: null };
  });
  afterEach(() => cleanup());

  it("shows each option's count and share as text, with voters, and the viewer's vote", () => {
    render(<PollCard workspaceId={ws} pollId={pollId} />);
    expect(screen.getByRole("heading", { name: "Ship on Friday?" })).toBeTruthy();
    const yes = screen.getByRole("radio", { name: "Yes" }) as HTMLInputElement;
    expect(yes.checked).toBe(true);
    // The result is the radio's description, so screen readers hear it.
    const description = document.getElementById(yes.getAttribute("aria-describedby")!)!;
    expect(description.textContent).toContain("2 votes · 67%");
    expect(description.textContent).toContain("Your vote");
    expect(description.textContent).toContain("Ada Lovelace and Sam Okoro");
    expect(screen.getByText(/3 voters/)).toBeTruthy();
  });

  it("votes for one option, and removes the vote", () => {
    render(<PollCard workspaceId={ws} pollId={pollId} />);
    fireEvent.click(screen.getByRole("radio", { name: "No" }));
    expect(mocks.vote).toHaveBeenCalledWith({ workspaceId: ws, pollId, optionIds: ["o1"] });
    fireEvent.click(screen.getByRole("button", { name: "Remove my vote" }));
    expect(mocks.vote).toHaveBeenLastCalledWith({ workspaceId: ws, pollId, optionIds: [] });
  });

  it("toggles options in a multiple choice poll", () => {
    mocks.data = view({ multiple: true });
    render(<PollCard workspaceId={ws} pollId={pollId} />);
    expect(screen.getByRole("group", { name: "Choose one or more options" })).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "No" }));
    expect(mocks.vote).toHaveBeenCalledWith({ workspaceId: ws, pollId, optionIds: ["o0", "o1"] });
    fireEvent.click(screen.getByRole("checkbox", { name: "Yes" }));
    expect(mocks.vote).toHaveBeenLastCalledWith({ workspaceId: ws, pollId, optionIds: [] });
  });

  it("an anonymous poll lists no voters", () => {
    mocks.data = view({ anonymous: true, options: [option(0, "Yes", { votes: 2, percent: 100, voters: [] }), option(1, "No")] });
    render(<PollCard workspaceId={ws} pollId={pollId} />);
    expect(screen.getByText("Anonymous")).toBeTruthy();
    expect(screen.queryByText(/Ada/)).toBeNull();
  });

  it("a closed poll shows results without inputs, who closed it, and no close", () => {
    mocks.data = view({ closedAt: new Date(), closedByLabel: "Ada", can: { vote: false, close: false, convert: true } });
    render(<PollCard workspaceId={ws} pollId={pollId} />);
    expect(screen.queryByRole("radio")).toBeNull();
    const results = within(screen.getByRole("list", { name: "Results" })).getAllByRole("listitem");
    expect(results[0]!.textContent).toContain("2 votes · 67%");
    expect(screen.getByText(/closed by Ada/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Close poll" })).toBeNull();
  });

  it("closes, and converts a conversation poll in a dialog that warns for private sources", () => {
    render(<PollCard workspaceId={ws} pollId={pollId} privateSource />);
    fireEvent.click(screen.getByRole("button", { name: "Close poll" }));
    expect(mocks.close).toHaveBeenCalledWith({ workspaceId: ws, pollId });
    fireEvent.click(screen.getByRole("button", { name: "Convert to decision" }));
    expect(screen.getByRole("dialog", { name: "Convert to a decision" }).textContent).toBe("private");
  });

  it("converts a discussion poll on the discussion's own form", () => {
    mocks.data = view({ conversationId: null, messageId: null, discussionId: "c000000000000000000000005", commentId: "c000000000000000000000006" });
    render(<PollCard workspaceId={ws} pollId={pollId} showQuestion={false} />);
    expect(screen.getByRole("link", { name: "Convert to decision" }).getAttribute("href")).toBe(`/workspace/${ws}/discussions/c000000000000000000000005?fromPoll=${pollId}#decision-proposal`);
    // The reply shows the question; the card keeps it for screen readers only.
    expect(screen.getByRole("heading", { name: "Poll: Ship on Friday?" }).className).toContain("sr-only");
  });

  it("links a converted poll to its decision", () => {
    mocks.data = view({ closedAt: new Date(), convertedTo: { id: "c000000000000000000000009", question: "Ship on Friday" }, can: { vote: false, close: false, convert: false } });
    render(<PollCard workspaceId={ws} pollId={pollId} />);
    expect(screen.getByRole("link", { name: "Converted to a decision: Ship on Friday" }).getAttribute("href")).toBe(`/workspace/${ws}/decisions/c000000000000000000000009`);
    expect(screen.queryByRole("button", { name: "Convert to decision" })).toBeNull();
  });

  it("says when a poll is gone", () => {
    mocks.data = undefined; mocks.error = { data: { code: "NOT_FOUND" } };
    render(<PollCard workspaceId={ws} pollId={pollId} />);
    expect(screen.getByText("This poll is no longer available.")).toBeTruthy();
  });

  it("shows the server's words when a vote is refused", () => {
    mocks.voteState = { isPending: false, variables: undefined, error: { data: { code: "CONFLICT" }, message: "This poll is closed." } };
    render(<PollCard workspaceId={ws} pollId={pollId} />);
    expect(screen.getByRole("alert").textContent).toBe("This poll is closed.");
  });
});

describe("poll card text", () => {
  it("names voters briefly", () => {
    expect(votersText([{ label: "Ada" }])).toBe("Ada");
    expect(votersText([{ label: "Ada" }, { label: "Sam" }, { label: "Lin" }])).toBe("Ada, Sam and Lin");
    expect(votersText([{ label: "Ada" }, { label: "Sam" }, { label: "Lin" }, { label: "Bo" }, { label: "Cy" }])).toBe("Ada, Sam and 3 others");
  });

  it("says when it closes", () => {
    const now = new Date("2027-01-01T09:00:00Z");
    expect(closesText(null, now)).toBeNull();
    expect(closesText(new Date("2027-01-01T09:20:00Z"), now)).toBe("Closes in 20 minutes");
    expect(closesText(new Date("2027-01-01T12:00:00Z"), now)).toBe("Closes in 3 hours");
    expect(closesText(new Date("2027-01-02T09:00:00Z"), now)).toBe("Closes tomorrow");
    expect(closesText(new Date("2027-01-01T08:00:00Z"), now)).toBe("Closing now");
  });
});
