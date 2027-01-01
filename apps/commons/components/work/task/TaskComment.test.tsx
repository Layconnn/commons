import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TaskCommentView } from "@repo/validators/task";

const mocks = vi.hoisted(() => ({ edit: vi.fn(), remove: vi.fn() }));

vi.mock("@/components/teams/teamMentionItems", () => ({ useTeamMentionItems: () => [], teamMentionHint: () => "" }));
vi.mock("@/hooks/useMentionMembers", () => ({
  useMentionMembers: () => ({ data: [], isFetching: false, isError: false, refetch: vi.fn() }),
}));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({ taskComment: { list: { invalidate: vi.fn() } }, task: { history: { invalidate: vi.fn() } } }),
    taskComment: {
      create: { useMutation: () => ({ mutateAsync: vi.fn(), isPending: false }) },
      edit: { useMutation: () => ({ mutateAsync: mocks.edit, isPending: false }) },
      delete: { useMutation: () => ({ mutateAsync: mocks.remove, isPending: false }) },
    },
  },
}));

import { DELETED_COPY, TaskComment } from "./TaskComment";

// One task comment (work FRD, F4, FR-15): Markdown, "(edited)", own edit and
// delete only, managers delete any, deleted comments and rule authors.

function comment(overrides: Partial<TaskCommentView> = {}): TaskCommentView {
  return {
    id: "c1", body: "Looks **right**", author: { id: "ada", label: "Ada Lovelace", avatarKey: null, ruleId: null },
    createdAt: new Date(Date.now() - 5 * 60_000), editedAt: null, deleted: false, viewer: { canEdit: true, canDelete: true }, ...overrides,
  };
}

const renderIn = (view: TaskCommentView) => render(<ol><TaskComment workspaceId="w1" taskId="t1" comment={view} /></ol>);

describe("TaskComment", () => {
  beforeEach(() => { mocks.edit.mockReset(); mocks.remove.mockReset(); });
  afterEach(() => cleanup());

  it("renders Markdown, the author and (edited), with the author's actions", () => {
    renderIn(comment({ editedAt: new Date() }));
    expect(screen.getByRole("listitem", { name: "Comment by Ada Lovelace" })).toBeTruthy();
    expect(screen.getByText("right").tagName).toBe("STRONG");
    expect(screen.getByText("(edited)")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit comment by Ada Lovelace" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete comment by Ada Lovelace" })).toBeTruthy();
  });

  it("shows a manager Delete but not Edit on another member's comment", () => {
    renderIn(comment({ author: { id: "sam", label: "Sam Okoro", avatarKey: null, ruleId: null }, viewer: { canEdit: false, canDelete: true } }));
    expect(screen.queryByRole("button", { name: "Edit comment by Sam Okoro" })).toBeNull();
    expect(screen.getByRole("button", { name: "Delete comment by Sam Okoro" })).toBeTruthy();
  });

  it("shows a member no actions on another member's comment", () => {
    renderIn(comment({ viewer: { canEdit: false, canDelete: false } }));
    expect(screen.queryByRole("button", { name: /comment by/ })).toBeNull();
  });

  it("shows a deleted comment as deleted, without actions or (edited)", () => {
    renderIn(comment({ body: "", deleted: true, editedAt: new Date(), viewer: { canEdit: false, canDelete: false } }));
    expect(screen.getByText(DELETED_COPY)).toBeTruthy();
    expect(screen.queryByText("(edited)")).toBeNull();
  });

  it("names a rule as its author", () => {
    renderIn(comment({ author: { id: null, label: "Commons automation · Triage", avatarKey: null, ruleId: "r1" }, viewer: { canEdit: false, canDelete: false } }));
    expect(screen.getByRole("listitem", { name: "Comment by Commons automation · Triage" })).toBeTruthy();
  });

  it("edits in place, and Escape cancels", async () => {
    mocks.edit.mockResolvedValue({});
    renderIn(comment());
    fireEvent.click(screen.getByRole("button", { name: "Edit comment by Ada Lovelace" }));
    let field = screen.getByRole("textbox", { name: "Edit comment" }) as HTMLTextAreaElement;
    expect(field.value).toBe("Looks **right**");
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Edit comment" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Edit comment by Ada Lovelace" }));
    field = screen.getByRole("textbox", { name: "Edit comment" }) as HTMLTextAreaElement;
    await userEvent.clear(field);
    await userEvent.type(field, "Looks fine");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.edit).toHaveBeenCalledWith({ workspaceId: "w1", commentId: "c1", body: "Looks fine" }));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Edit comment" })).toBeNull());
  });

  it("asks before deleting", async () => {
    mocks.remove.mockResolvedValue({ ok: true });
    renderIn(comment());
    fireEvent.click(screen.getByRole("button", { name: "Delete comment by Ada Lovelace" }));
    expect(screen.getByRole("group", { name: "Delete this comment?" })).toBeTruthy();
    expect(mocks.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith({ workspaceId: "w1", commentId: "c1" }));
  });
});
