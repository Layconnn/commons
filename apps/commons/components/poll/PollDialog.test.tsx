import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { FormEvent } from "react";

const mocks = vi.hoisted(() => ({ create: vi.fn(), error: null as unknown, isPending: false }));
vi.mock("@/hooks/usePoll", () => ({
  useCreatePoll: () => ({ mutateAsync: mocks.create, error: mocks.error, isPending: mocks.isPending }),
}));

import { PollButton } from "./PollButton";
import { pollDraftProblems, PollDialog } from "./PollDialog";

const ws = "c000000000000000000000001";
const draft = (overrides = {}) => ({ question: "Ship on Friday?", options: ["Yes", "No"], multiple: false, anonymous: false, closing: "none" as const, custom: "", ...overrides });

describe("pollDraftProblems", () => {
  it("accepts a question with two options", () => {
    expect(pollDraftProblems(draft())).toEqual({});
  });

  it("needs a question, two filled options and different options", () => {
    expect(pollDraftProblems(draft({ question: "  " })).question).toBe("Write the question.");
    expect(pollDraftProblems(draft({ options: ["Yes", " "] })).options).toBe("Add at least two options.");
    expect(pollDraftProblems(draft({ options: ["Yes", "yes"] })).option).toEqual({ 1: "Each option must be different." });
    expect(pollDraftProblems(draft({ options: ["Yes", "x".repeat(121)] })).option?.[1]).toBe("Keep options under 120 characters.");
  });

  it("checks a custom closing time is 5 minutes to 30 days ahead", () => {
    const now = new Date("2027-01-01T09:00:00");
    expect(pollDraftProblems(draft({ closing: "custom", custom: "" }), now).closing).toBe("Pick a closing date and time.");
    expect(pollDraftProblems(draft({ closing: "custom", custom: "2027-01-01T09:02" }), now).closing).toBe("Choose a closing time at least 5 minutes from now.");
    expect(pollDraftProblems(draft({ closing: "custom", custom: "2027-02-15T09:00" }), now).closing).toBe("Choose a closing time within 30 days.");
    expect(pollDraftProblems(draft({ closing: "custom", custom: "2027-01-02T09:00" }), now).closing).toBeUndefined();
  });
});

describe("PollDialog", () => {
  beforeEach(() => { mocks.create.mockReset(); mocks.create.mockResolvedValue({ id: "p" }); mocks.error = null; mocks.isPending = false; });
  afterEach(() => cleanup());

  it("posts a poll in a conversation with its choices", async () => {
    const onClose = vi.fn();
    render(<PollDialog workspaceId={ws} place={{ conversationId: "c000000000000000000000003" }} onClose={onClose} />);
    expect(screen.getByRole("dialog", { name: "Create a poll" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Question"), { target: { value: " Where do we meet? " } });
    fireEvent.change(screen.getByRole("textbox", { name: "Option 1" }), { target: { value: "Lagos" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Option 2" }), { target: { value: "Remote" } });
    fireEvent.click(screen.getByRole("button", { name: "Add an option" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Option 3" }), { target: { value: "Abuja" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Allow more than one choice/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Anonymous votes/ }));
    fireEvent.click(screen.getByRole("button", { name: "Post poll" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId: ws, conversationId: "c000000000000000000000003", question: "Where do we meet?", options: ["Lagos", "Remote", "Abuja"], multiple: true, anonymous: true,
      clientNonce: expect.any(String),
    }));
    expect(mocks.create.mock.calls[0]![0]).not.toHaveProperty("closesAt");
  });

  it("posts a discussion reply poll with a closing time, and never submits an outer form", async () => {
    const outer = vi.fn((event: FormEvent) => event.preventDefault());
    render(<form onSubmit={outer}><PollDialog workspaceId={ws} place={{ discussionId: "c000000000000000000000005", parentCommentId: "c000000000000000000000006" }} initial={{ question: "Lunch?", options: ["Rice", "Beans"] }} onClose={vi.fn()} /></form>);
    fireEvent.change(screen.getByLabelText("Closes"), { target: { value: "1d" } });
    fireEvent.click(screen.getByRole("button", { name: "Post poll" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalled());
    const input = mocks.create.mock.calls[0]![0];
    expect(input).toMatchObject({ discussionId: "c000000000000000000000005", parentCommentId: "c000000000000000000000006", question: "Lunch?", options: ["Rice", "Beans"] });
    expect(input.closesAt).toBeInstanceOf(Date);
    expect(outer).not.toHaveBeenCalled();
  });

  it("explains what's missing and does not post", () => {
    render(<PollDialog workspaceId={ws} place={{ conversationId: "c000000000000000000000003" }} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Post poll" }));
    expect(mocks.create).not.toHaveBeenCalled();
    expect(screen.getByText("Write the question.")).toBeTruthy();
    expect(screen.getByText("Add at least two options.")).toBeTruthy();
    expect(screen.getByLabelText("Question").getAttribute("aria-invalid")).toBe("true");
  });

  it("keeps two options at least and up to ten", () => {
    render(<PollDialog workspaceId={ws} place={{ conversationId: "c000000000000000000000003" }} onClose={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /Remove option/ })).toBeNull();
    for (let index = 0; index < 8; index++) fireEvent.click(screen.getByRole("button", { name: "Add an option" }));
    expect(screen.getAllByRole("textbox", { name: /Option \d+/ })).toHaveLength(10);
    expect(screen.queryByRole("button", { name: "Add an option" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove option 10" }));
    expect(screen.getAllByRole("textbox", { name: /Option \d+/ })).toHaveLength(9);
  });

  it("shows the server's refusal and keeps the draft", () => {
    mocks.error = { data: { code: "FORBIDDEN" }, message: "Join the conversation to post a poll." };
    render(<PollDialog workspaceId={ws} place={{ conversationId: "c000000000000000000000003" }} onClose={vi.fn()} />);
    expect(screen.getByRole("alert").textContent).toContain("Join the conversation to post a poll.");
  });

  it("closes on Escape", () => {
    const onClose = vi.fn();
    render(<PollDialog workspaceId={ws} place={{ conversationId: "c000000000000000000000003" }} onClose={onClose} />);
    fireEvent.keyDown(screen.getByLabelText("Question"), { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});

describe("PollButton", () => {
  afterEach(() => cleanup());
  it("opens the dialog from the composer and renders nothing without a place", () => {
    const { rerender } = render(<PollButton workspaceId={ws} conversationId="c000000000000000000000003" />);
    fireEvent.click(screen.getByRole("button", { name: "Poll" }));
    expect(screen.getByRole("dialog", { name: "Create a poll" })).toBeTruthy();
    rerender(<PollButton workspaceId={ws} />);
    expect(screen.queryByRole("button", { name: "Poll" })).toBeNull();
  });
});
