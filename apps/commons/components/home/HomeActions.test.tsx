import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";

type Mutation = {
  mutate: ReturnType<typeof vi.fn>; reset: ReturnType<typeof vi.fn>;
  isPending: boolean; isSuccess: boolean; error: null | { data: { code: string } }; variables?: Record<string, unknown>;
};
// Each answer succeeds at once, unless a test says otherwise.
const mutation = (): Mutation => ({ mutate: vi.fn((_input: unknown, options?: { onSuccess?: () => void }) => options?.onSuccess?.()), reset: vi.fn(), isPending: false, isSuccess: false, error: null });

const mocks = vi.hoisted(() => ({
  respond: null as unknown as Mutation,
  create: null as unknown as Mutation,
  viewer: undefined as undefined | { canRespond: boolean; review: { state: string } | null },
  createOptions: null as null | { onSuccess: () => void },
  invalidateComments: vi.fn(),
}));

vi.mock("@/hooks/useDecisionReviews", () => ({
  useReviewActions: () => ({ respond: mocks.respond }),
  useDecisionReviews: (_workspaceId: string, _decisionId: string, enabled: boolean) => ({ data: enabled && mocks.viewer ? { viewer: mocks.viewer } : undefined }),
}));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({ comment: { invalidate: mocks.invalidateComments } }),
    comment: { create: { useMutation: (options: { onSuccess: () => void }) => { mocks.createOptions = options; return mocks.create; } } },
  },
}));

import { QuickReply, ReviewActions } from "./HomeActions";

const ids = { workspaceId: "c000000000000000000000001", decisionId: "c000000000000000000000002" };
const review = <ReviewActions {...ids} version={3} href="/workspace/w/decisions/d" title="Flat pricing" />;

describe("ReviewActions", () => {
  beforeEach(() => { mocks.respond = mutation(); mocks.viewer = undefined; });
  afterEach(cleanup);

  it("approves the version the member saw", () => {
    render(review);
    fireEvent.click(screen.getByRole("button", { name: "Approve Flat pricing" }));
    expect(mocks.respond.mutate).toHaveBeenCalledWith({ ...ids, expectedVersion: 3, response: "APPROVED" }, expect.anything());
  });

  it("asks why before sending an objection", () => {
    render(review);
    fireEvent.click(screen.getByRole("button", { name: "Object to Flat pricing" }));
    const send = screen.getByRole("button", { name: "Send objection" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Why do you object?"), { target: { value: "  Too cheap for large teams  " } });
    fireEvent.click(send);
    expect(mocks.respond.mutate).toHaveBeenCalledWith({ ...ids, expectedVersion: 3, response: "OBJECTED", note: "Too cheap for large teams" }, expect.anything());
  });

  it("says when the proposal changed and links to it", () => {
    mocks.respond.error = { data: { code: "CONFLICT" } };
    render(review);
    expect(screen.getByRole("alert").textContent).toContain("This proposal changed since you loaded it.");
    expect(screen.getByRole("link", { name: "Open it" }).getAttribute("href")).toBe("/workspace/w/decisions/d");
  });

  it("says when the review is no longer needed, or failed", () => {
    mocks.respond.error = { data: { code: "NOT_FOUND" } };
    const { rerender } = render(review);
    expect(screen.getByRole("alert").textContent).toBe("Your review is no longer needed on this proposal.");
    mocks.respond.error = { data: { code: "INTERNAL_SERVER_ERROR" } };
    rerender(<ReviewActions {...ids} version={3} href="/x" title="Flat pricing" />);
    expect(screen.getByRole("alert").textContent).toBe("Could not send your review. Please try again.");
  });

  it("goes back from an objection without sending it", () => {
    render(review);
    fireEvent.click(screen.getByRole("button", { name: "Object to Flat pricing" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Approve Flat pricing" })).toBeTruthy();
    expect(mocks.respond.mutate).not.toHaveBeenCalled();
  });

  // As the list does: an answered review stays.
  function Kept({ decide = false }: { decide?: boolean }) {
    const [answered, setAnswered] = useState(false);
    return <ReviewActions {...ids} version={3} href="/workspace/w/decisions/d" title="Flat pricing" answered={answered} onAnswered={() => setAnswered(true)} decide={decide} />;
  }

  it("says what was answered, and a second answer replaces the first (FR-26)", () => {
    render(<Kept decide />);
    fireEvent.click(screen.getByRole("button", { name: "Approve Flat pricing" }));
    expect(screen.getByRole("status").textContent).toBe("You approved this");
    expect(screen.getByRole("link", { name: "Open decision" }).getAttribute("href")).toBe("/workspace/w/decisions/d");
    const change = screen.getByRole("button", { name: "Change my answer: Flat pricing" });
    expect(document.activeElement).toBe(change);

    fireEvent.click(change);
    fireEvent.click(screen.getByRole("button", { name: "Keep my answer" }));
    expect(screen.getByRole("status").textContent).toBe("You approved this");

    fireEvent.click(screen.getByRole("button", { name: "Change my answer: Flat pricing" }));
    fireEvent.click(screen.getByRole("button", { name: "Object to Flat pricing" }));
    fireEvent.change(screen.getByLabelText("Why do you object?"), { target: { value: "Too cheap" } });
    fireEvent.click(screen.getByRole("button", { name: "Send objection" }));
    expect(screen.getByRole("status").textContent).toBe("You objected");
    expect(mocks.respond.mutate).toHaveBeenLastCalledWith({ ...ids, expectedVersion: 3, response: "OBJECTED", note: "Too cheap" }, expect.anything());
  });

  it("follows the answer on record, and offers no change once the proposal is closed", () => {
    mocks.viewer = { canRespond: false, review: { state: "DISAGREE_COMMIT" } };
    render(<Kept />);
    fireEvent.click(screen.getByRole("button", { name: "Approve Flat pricing" }));
    expect(screen.getByRole("status").textContent).toBe("You disagreed and committed");
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("QuickReply", () => {
  beforeEach(() => { mocks.create = mutation(); mocks.createOptions = null; mocks.invalidateComments.mockReset(); });
  afterEach(cleanup);

  it("replies in the thread with one key per text, then marks the item done", () => {
    const onReplied = vi.fn();
    render(<QuickReply discussionId="c000000000000000000000003" parentCommentId="c000000000000000000000004" actor="Sam" onReplied={onReplied} />);
    const input = screen.getByLabelText("Reply to Sam");
    expect((screen.getByRole("button", { name: "Reply" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: " Checked it, B works " } });
    fireEvent.submit(input.closest("form")!);
    fireEvent.submit(input.closest("form")!);
    const [first, second] = mocks.create.mutate.mock.calls.map(([args]) => args);
    expect(first).toMatchObject({ discussionId: "c000000000000000000000003", parentCommentId: "c000000000000000000000004", body: "Checked it, B works" });
    expect(second.idempotencyKey).toBe(first.idempotencyKey);
    fireEvent.change(input, { target: { value: "Something else" } });
    fireEvent.submit(input.closest("form")!);
    expect(mocks.create.mutate.mock.calls[2]![0].idempotencyKey).not.toBe(first.idempotencyKey);

    mocks.createOptions!.onSuccess();
    expect(onReplied).toHaveBeenCalledOnce();
    expect(mocks.invalidateComments).toHaveBeenCalled();
  });

  it("replies to the discussion itself when there is no comment, and keeps the text on failure", () => {
    mocks.create.error = { data: { code: "INTERNAL_SERVER_ERROR" } };
    render(<QuickReply discussionId="c000000000000000000000003" parentCommentId={null} actor={null} onReplied={() => {}} />);
    const input = screen.getByLabelText("Reply to this");
    fireEvent.change(input, { target: { value: "Thanks" } });
    fireEvent.submit(input.closest("form")!);
    expect(mocks.create.mutate.mock.calls[0]![0]).not.toHaveProperty("parentCommentId");
    expect(screen.getByRole("alert").textContent).toBe("Could not send your reply. Your text is still here.");
    expect((input as HTMLInputElement).value).toBe("Thanks");
  });
});
