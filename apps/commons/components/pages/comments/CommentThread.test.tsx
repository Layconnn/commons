import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CommentThreadView } from "@repo/validators/page-comment";

const mocks = vi.hoisted(() => ({ reply: vi.fn(), edit: vi.fn(), remove: vi.fn(), resolve: vi.fn(), reopen: vi.fn() }));

vi.mock("@/components/teams/teamMentionItems", () => ({ useTeamMentionItems: () => [], teamMentionHint: () => "" }));
vi.mock("@/hooks/useMentionMembers", () => ({
  useMentionMembers: () => ({ data: [], isFetching: false, isError: false, refetch: vi.fn() }),
}));
vi.mock("./useComments", () => ({
  usePageCommentActions: () => ({
    reply: { mutateAsync: mocks.reply, isPending: false },
    edit: { mutateAsync: mocks.edit, isPending: false },
    remove: { mutateAsync: mocks.remove, isPending: false },
    resolve: { mutateAsync: mocks.resolve, isPending: false },
    reopen: { mutateAsync: mocks.reopen, isPending: false },
    create: { mutateAsync: vi.fn(), isPending: false },
  }),
}));

import { CommentThread, DELETED_COPY } from "./CommentThread";

// One thread (knowledge FRD, FR-35, FR-36): replies, "(edited)", deleted
// comments, own edit and delete only, and who resolved it.

const comment = (id: string, overrides: Record<string, unknown> = {}) => ({
  id, author: { id: "ada", label: "Ada Lovelace" }, body: "Looks **right**", editedAt: null, deletedAt: null,
  createdAt: new Date(Date.now() - 5 * 60_000), can: { edit: true, delete: true }, ...overrides,
});

function view(overrides: Partial<CommentThreadView> = {}): CommentThreadView {
  return {
    id: "t1", pageId: "p1", blockId: "b-1", quote: "ship on Friday", anchorStart: "AAA=", anchorEnd: "AAE=", resolvedAt: null, resolvedByLabel: null,
    createdBy: { id: "ada", label: "Ada Lovelace" }, createdAt: new Date(),
    comments: [comment("c1"), comment("c2", { author: { id: "sam", label: "Sam Okoro" }, body: "Agreed", editedAt: new Date(), can: { edit: false, delete: false } })],
    can: { reply: true, resolve: true }, ...overrides,
  };
}

describe("CommentThread", () => {
  beforeEach(() => { for (const fn of Object.values(mocks)) fn.mockReset(); });
  afterEach(() => cleanup());

  it("shows the quote, each comment with its author, and (edited)", () => {
    render(<CommentThread thread={view()} workspaceId="w" place="attached" active={false} />);
    const article = screen.getByRole("article", { name: "Thread on “ship on Friday”" });
    expect(within(article).getByText("ship on Friday")).toBeTruthy();
    const sam = screen.getByRole("listitem", { name: "Comment by Sam Okoro" });
    expect(within(sam).getByText("(edited)")).toBeTruthy();
    expect(screen.getByText("right").tagName).toBe("STRONG");
    // Only your own comments can be edited or deleted.
    expect(screen.getByRole("button", { name: "Edit comment by Ada Lovelace" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit comment by Sam Okoro" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete comment by Sam Okoro" })).toBeNull();
  });

  it("shows a deleted comment as deleted, without actions", () => {
    render(<CommentThread thread={view({ comments: [comment("c1", { body: "", deletedAt: new Date() }), comment("c2")] })} workspaceId="w" place="attached" active={false} />);
    expect(screen.getByText(DELETED_COPY)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Edit comment by Ada Lovelace" })).toHaveLength(1);
  });

  it("edits a comment in place", async () => {
    mocks.edit.mockResolvedValue({});
    render(<CommentThread thread={view()} workspaceId="w" place="attached" active={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit comment by Ada Lovelace" }));
    const field = screen.getByRole("textbox", { name: "Edit comment" }) as HTMLTextAreaElement;
    expect(field.value).toBe("Looks **right**");
    await userEvent.clear(field);
    await userEvent.type(field, "Looks fine");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.edit).toHaveBeenCalledWith({ commentId: "c1", body: "Looks fine" }));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Edit comment" })).toBeNull());
  });

  it("asks before deleting", async () => {
    mocks.remove.mockResolvedValue({ ok: true });
    render(<CommentThread thread={view()} workspaceId="w" place="attached" active={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete comment by Ada Lovelace" }));
    const confirm = screen.getByRole("group", { name: "Delete this comment?" });
    fireEvent.click(within(confirm).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith({ commentId: "c1" }));
  });

  it("replies, and shows who resolved a resolved thread", async () => {
    mocks.reply.mockResolvedValue({});
    const { rerender } = render(<CommentThread thread={view()} workspaceId="w" place="attached" active={false} />);
    const field = screen.getByRole("textbox", { name: "Reply to thread on “ship on Friday”" });
    await userEvent.type(field, "On it");
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    await waitFor(() => expect(mocks.reply).toHaveBeenCalledWith({ threadId: "t1", body: "On it" }));
    rerender(<CommentThread thread={view({ resolvedAt: new Date(), resolvedByLabel: "Sam Okoro" })} workspaceId="w" place="unknown" active={false} />);
    expect(screen.getByText(/Resolved by Sam Okoro/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reopen thread on “ship on Friday”" })).toBeTruthy();
  });

  it("hides Resolve and Reply when the viewer may not", () => {
    render(<CommentThread thread={view({ can: { reply: false, resolve: false } })} workspaceId="w" place="detached" active={false} />);
    expect(screen.queryByRole("button", { name: /Resolve thread/ })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
