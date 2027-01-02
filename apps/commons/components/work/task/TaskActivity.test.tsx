import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TaskCommentView, TaskHistoryItem } from "@repo/validators/task";

const mocks = vi.hoisted(() => ({
  comments: [] as unknown[],
  history: [] as unknown[],
  hasNextPage: false,
  fetchNextPage: vi.fn(),
  create: vi.fn(),
  invalidate: vi.fn(),
}));

vi.mock("@/components/teams/teamMentionItems", () => ({ useTeamMentionItems: () => [], teamMentionHint: () => "" }));
vi.mock("@/hooks/useMentionMembers", () => ({
  useMentionMembers: () => ({ data: [], isFetching: false, isError: false, refetch: vi.fn() }),
}));
vi.mock("@/lib/trpc/api-client", () => {
  const mutation = (fn?: (...args: unknown[]) => unknown) => ({ useMutation: () => ({ mutateAsync: fn ?? vi.fn(), isPending: false }) });
  return {
    trpc: {
      useUtils: () => ({ taskComment: { list: { invalidate: mocks.invalidate } }, task: { history: { invalidate: mocks.invalidate } } }),
      taskComment: {
        list: { useQuery: () => ({ data: mocks.comments, isPending: false, error: null, refetch: vi.fn(), isFetching: false }) },
        create: mutation((...args: unknown[]) => mocks.create(...args)),
        edit: mutation(),
        delete: mutation(),
      },
      task: {
        history: {
          useInfiniteQuery: () => ({
            data: { pages: [{ items: mocks.history, nextCursor: mocks.hasNextPage ? "e0" : null }] },
            isPending: false, error: null, hasNextPage: mocks.hasNextPage, fetchNextPage: mocks.fetchNextPage, isFetchingNextPage: false,
          }),
        },
      },
    },
  };
});

import { mergeActivity, TaskActivity } from "./TaskActivity";

// A task's activity (work FRD, F3.4, F4, FR-15, FR-16): comments and history
// in time order, "Comments only", a rule's comment once, earlier history on
// request, and the comment box.

const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000);

function comment(id: string, minutesAgo: number, overrides: Partial<TaskCommentView> = {}): TaskCommentView {
  return {
    id, body: `Comment ${id}`, author: { id: "ada", label: "Ada Lovelace", avatarKey: null, ruleId: null },
    createdAt: at(minutesAgo), editedAt: null, deleted: false, viewer: { canEdit: true, canDelete: true }, ...overrides,
  };
}

function event(id: string, minutesAgo: number, overrides: Partial<TaskHistoryItem> = {}): TaskHistoryItem {
  return {
    id, field: "status", from: "TODO", to: "IN_PROGRESS", at: at(minutesAgo),
    actor: { id: "sam", label: "Sam Okoro", ruleId: null, kind: "member" }, ...overrides,
  };
}

describe("mergeActivity", () => {
  it("puts comments and history in time order and drops a rule comment's history line", () => {
    const rule = comment("c2", 5, { author: { id: null, label: "Commons automation · Triage", avatarKey: null, ruleId: "r1" } });
    const entries = mergeActivity([comment("c1", 30), rule], [event("e1", 60), event("e2", 10), event("e3", 5, { field: "comment", to: { commentId: "c2" } })]);
    expect(entries.map((entry) => entry.id)).toEqual(["h-e1", "c-c1", "h-e2", "c-c2"]);
  });

  it("keeps only comments for Comments only", () => {
    expect(mergeActivity([comment("c1", 30)], [event("e1", 60)], true).map((entry) => entry.type)).toEqual(["comment"]);
  });

  it("orders history before a comment written at the same instant", () => {
    const same = at(1);
    expect(mergeActivity([comment("c1", 0, { createdAt: same })], [event("e1", 0, { at: same })]).map((entry) => entry.type)).toEqual(["history", "comment"]);
  });
});

describe("TaskActivity", () => {
  beforeEach(() => {
    mocks.comments = [comment("c1", 30), comment("c2", 3, { author: { id: "sam", label: "Sam Okoro", avatarKey: null, ruleId: null }, viewer: { canEdit: false, canDelete: false } })];
    mocks.history = [event("e1", 10)];
    mocks.hasNextPage = false;
    mocks.create.mockReset();
    mocks.fetchNextPage.mockReset();
  });
  afterEach(() => cleanup());

  it("lists comments and history lines, and Comments only hides history", () => {
    render(<TaskActivity workspaceId="w1" taskId="t1" />);
    const list = screen.getByRole("list", { name: "Comments and history" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText(/changed status from Todo to In progress/)).toBeTruthy();
    expect(screen.getByText("2 comments")).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: "Comments only" }));
    expect(screen.getByRole("switch", { name: "Comments only" }).getAttribute("aria-checked")).toBe("true");
    expect(within(screen.getByRole("list", { name: "Comments" })).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByText(/changed status from Todo to In progress/)).toBeNull();
  });

  it("loads earlier history on request", () => {
    mocks.hasNextPage = true;
    render(<TaskActivity workspaceId="w1" taskId="t1" />);
    fireEvent.click(screen.getByRole("button", { name: "Show earlier history" }));
    expect(mocks.fetchNextPage).toHaveBeenCalled();
  });

  it("says when there is nothing yet", () => {
    mocks.comments = [];
    mocks.history = [];
    render(<TaskActivity workspaceId="w1" taskId="t1" />);
    expect(screen.getByText("Nothing here yet.")).toBeTruthy();
  });

  it("sends a comment with Ctrl+Enter and clears the box", async () => {
    mocks.create.mockResolvedValue({});
    render(<TaskActivity workspaceId="w1" taskId="t1" />);
    const field = screen.getByRole("textbox", { name: "Comment" }) as HTMLTextAreaElement;
    await userEvent.type(field, "Ship it");
    fireEvent.keyDown(field, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith({ workspaceId: "w1", taskId: "t1", body: "Ship it" }));
    await waitFor(() => expect(field.value).toBe(""));
  });

  it("keeps the text and shows why when a comment is refused", async () => {
    mocks.create.mockRejectedValue(new Error("Too many requests. Try again in a minute."));
    render(<TaskActivity workspaceId="w1" taskId="t1" />);
    const field = screen.getByRole("textbox", { name: "Comment" }) as HTMLTextAreaElement;
    await userEvent.type(field, "Hello");
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    expect(await screen.findByText("Too many requests. Try again in a minute.")).toBeTruthy();
    expect(field.value).toBe("Hello");
  });

  it("refuses an empty comment", async () => {
    render(<TaskActivity workspaceId="w1" taskId="t1" />);
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    expect(await screen.findByText("Write a comment.")).toBeTruthy();
    expect(mocks.create).not.toHaveBeenCalled();
  });
});
