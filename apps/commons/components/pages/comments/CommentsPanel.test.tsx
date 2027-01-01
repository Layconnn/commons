import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PageMeta } from "@repo/validators/page";
import type { CommentThreadView } from "@repo/validators/page-comment";

const mocks = vi.hoisted(() => ({
  open: [] as unknown[],
  resolved: [] as unknown[],
  counts: { open: 0, resolved: 0 },
  create: vi.fn(),
  reply: vi.fn(),
  resolve: vi.fn(),
  reopen: vi.fn(),
  edit: vi.fn(),
  remove: vi.fn(),
  openPanel: vi.fn(),
}));

vi.mock("@/components/teams/teamMentionItems", () => ({ useTeamMentionItems: () => [], teamMentionHint: () => "" }));
vi.mock("@/hooks/useMentionMembers", () => ({
  useMentionMembers: () => ({ data: [], isFetching: false, isError: false, refetch: vi.fn() }),
}));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({ pageComment: { list: { invalidate: vi.fn() }, counts: { invalidate: vi.fn() } } }),
    pageComment: {
      list: {
        useQuery: (input: { status: string }, options?: { enabled?: boolean }) => {
          const enabled = options?.enabled ?? true;
          const data = input.status === "resolved" ? mocks.resolved : mocks.open;
          return { data: enabled ? data : undefined, isPending: !enabled, fetchStatus: "idle", isError: false, isFetching: false, refetch: vi.fn() };
        },
      },
      counts: { useQuery: () => ({ data: mocks.counts }) },
      create: { useMutation: () => ({ mutateAsync: mocks.create, isPending: false }) },
      reply: { useMutation: () => ({ mutateAsync: mocks.reply, isPending: false }) },
      edit: { useMutation: () => ({ mutateAsync: mocks.edit, isPending: false }) },
      delete: { useMutation: () => ({ mutateAsync: mocks.remove, isPending: false }) },
      resolve: { useMutation: () => ({ mutateAsync: mocks.resolve, isPending: false }) },
      reopen: { useMutation: () => ({ mutateAsync: mocks.reopen, isPending: false }) },
    },
  },
}));

import { PagePanelContext } from "@/components/pages/SidePanel";
import { commentStore } from "@/lib/pages/editor/comment-highlights";
import { CommentAction } from "./CommentAction";
import { CommentsButton } from "./CommentsButton";
import { CommentsPanel, orderThreads } from "./CommentsPanel";

// The comments panel (knowledge FRD, F9, FR-34 to FR-37): threads in the page's
// order with Detached ones apart, the Resolved tab, a new thread from
// "Comment", the empty state, and the store that feeds the editor's highlights.

let pageSeq = 0;
const ws = "c000000000000000000000001";

function meta(overrides: Partial<PageMeta> = {}): PageMeta {
  pageSeq += 1;
  return {
    id: `cpage00000000000000000${String(pageSeq).padStart(3, "0")}`, workspaceId: ws, kind: "DOC", title: "Runbook", icon: null, access: "WORKSPACE",
    parentId: null, databaseId: null, isTemplate: false, fromTemplate: null, createdBy: { id: "ada", label: "Ada" }, owner: { id: "ada", label: "Ada" },
    editors: [], createdAt: new Date(), lastEditedAt: null, lastEditedLabel: null, archivedAt: null, wordCount: 10, breadcrumbs: [],
    viewer: { canRead: true, canComment: true, canEdit: true, canManage: false, canTrash: true, canVerify: false },
    verification: null, counts: { children: 0, comments: 0, backlinks: 0, decisions: 0 }, ...overrides,
  };
}

function thread(id: string, quote: string, overrides: Partial<CommentThreadView> = {}): CommentThreadView {
  return {
    id, pageId: "p", blockId: "b-1", quote, anchorStart: "AAA=", anchorEnd: "AAE=", resolvedAt: null, resolvedByLabel: null,
    createdBy: { id: "ada", label: "Ada" }, createdAt: new Date("2027-01-01T10:00:00Z"),
    comments: [{ id: `${id}-c1`, author: { id: "ada", label: "Ada" }, body: `About ${quote}`, editedAt: null, deletedAt: null, createdAt: new Date("2027-01-01T10:00:00Z"), can: { edit: true, delete: true } }],
    can: { reply: true, resolve: true }, ...overrides,
  };
}

function renderPanel(page: PageMeta, open = true) {
  const onClose = vi.fn();
  const utils = render(<PagePanelContext.Provider value={{ panel: open ? "comments" : null, open: mocks.openPanel, close: onClose }}>
    <CommentsButton page={page} />
    <CommentsPanel page={page} open={open} onClose={onClose} />
  </PagePanelContext.Provider>);
  return { ...utils, onClose };
}

describe("CommentsPanel", () => {
  beforeEach(() => {
    mocks.open = []; mocks.resolved = []; mocks.counts = { open: 0, resolved: 0 };
    for (const fn of [mocks.create, mocks.reply, mocks.resolve, mocks.reopen, mocks.edit, mocks.remove, mocks.openPanel]) fn.mockReset();
  });
  afterEach(() => cleanup());

  it("shows the empty state and the header count", () => {
    const page = meta();
    renderPanel(page);
    expect(screen.getByRole("complementary", { name: "Comments" })).toBeTruthy();
    expect(screen.getByText("No comments. Select text and choose Comment.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Comments" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("lists open threads in the page's order and detached ones apart", () => {
    const page = meta();
    mocks.open = [thread("t1", "first written"), thread("t2", "earlier in the page"), thread("t3", "deleted text")];
    mocks.counts = { open: 3, resolved: 1 };
    const store = commentStore(page.id);
    renderPanel(page);
    // The panel feeds the editor's highlights.
    expect(store.get().threads.map((item) => item.id)).toEqual(["t1", "t2", "t3"]);
    act(() => {
      store.setEditor(true);
      store.setResolved({ t1: { status: "attached", from: 40, to: 50, reanchored: false }, t2: { status: "attached", from: 3, to: 9, reanchored: false }, t3: { status: "detached" } });
    });
    const open = within(screen.getByRole("list", { name: "Open threads" })).getAllByRole("article");
    expect(open.map((item) => item.getAttribute("aria-label"))).toEqual(["Thread on “earlier in the page”", "Thread on “first written”"]);
    const detached = within(screen.getByRole("list", { name: "Detached threads" })).getAllByRole("article");
    expect(detached).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "Detached" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Comments, 3 open" })).toBeTruthy();
    // The quote of an attached thread shows its text in the page.
    fireEvent.click(within(open[0]!).getByRole("button", { name: /Show in page/ }));
    expect(store.get().jump?.id).toBe("t2");
    expect(store.get().activeId).toBe("t2");
  });

  it("keeps creation order with no editor, and orders pure data with orderThreads", () => {
    const threads = [thread("a", "one"), thread("b", "two")];
    expect(orderThreads(threads, {}, false).attached.map((item) => item.id)).toEqual(["a", "b"]);
    expect(orderThreads(threads, { a: { status: "detached" } }, false).detached).toHaveLength(0);
    expect(orderThreads(threads, { a: { status: "detached" } }, true).detached.map((item) => item.id)).toEqual(["a"]);
  });

  it("starts a thread from Comment with its quote and anchor, then clears the draft", async () => {
    const page = meta();
    const created = thread("t9", "the vendor may slip");
    mocks.create.mockResolvedValue(created);
    const { rerender } = renderPanel(page, false);
    // Closed: nothing shows, but "Comment" asks for the panel.
    expect(screen.queryByRole("complementary")).toBeNull();
    render(<CommentAction pageId={page.id} blockId="b-2" quote=" the vendor may slip " anchorStart="AAA=" anchorEnd="AAE=" />);
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(mocks.openPanel).toHaveBeenCalledWith("comments"));
    rerender(<PagePanelContext.Provider value={{ panel: "comments", open: mocks.openPanel, close: vi.fn() }}>
      <CommentsPanel page={page} open onClose={vi.fn()} />
    </PagePanelContext.Provider>);
    const draft = screen.getByRole("region", { name: "New comment" });
    expect(within(draft).getByText("the vendor may slip")).toBeTruthy();
    const field = within(draft).getByRole("textbox", { name: "Comment" });
    await userEvent.type(field, "Who owns the vendor call?");
    fireEvent.click(within(draft).getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith({
      pageId: page.id, blockId: "b-2", quote: "the vendor may slip", anchorStart: "AAA=", anchorEnd: "AAE=", body: "Who owns the vendor call?",
    }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "New comment" })).toBeNull());
    expect(commentStore(page.id).get().activeId).toBe("t9");
  });

  it("refuses an empty first comment and keeps a refused one with the reason", async () => {
    const page = meta();
    mocks.create.mockRejectedValue(new Error("This page is in the trash."));
    renderPanel(page);
    act(() => commentStore(page.id).startDraft({ blockId: "b-1", quote: "Launch plan", anchorStart: null, anchorEnd: null }));
    const draft = screen.getByRole("region", { name: "New comment" });
    fireEvent.click(within(draft).getByRole("button", { name: "Comment" }));
    expect((await within(draft).findByText("Write a comment.")).closest("p")?.getAttribute("role")).toBe("alert");
    await userEvent.type(within(draft).getByRole("textbox", { name: "Comment" }), "Still here");
    fireEvent.click(within(draft).getByRole("button", { name: "Comment" }));
    expect(await within(draft).findByText("This page is in the trash.")).toBeTruthy();
    expect((within(draft).getByRole("textbox", { name: "Comment" }) as HTMLTextAreaElement).value).toBe("Still here");
  });

  it("resolves an open thread and lists resolved ones under Resolved", async () => {
    const page = meta();
    mocks.open = [thread("t1", "ship on Friday")];
    mocks.resolved = [thread("t4", "old question", { resolvedAt: new Date(), resolvedByLabel: "Sam Okoro" })];
    mocks.resolve.mockResolvedValue({});
    renderPanel(page);
    fireEvent.click(screen.getByRole("button", { name: "Resolve thread on “ship on Friday”" }));
    await waitFor(() => expect(mocks.resolve).toHaveBeenCalledWith({ threadId: "t1" }));
    fireEvent.click(screen.getByRole("button", { name: /^Resolved/ }));
    const resolved = within(screen.getByRole("list", { name: "Resolved threads" })).getByRole("article");
    expect(within(resolved).getByText(/Resolved by Sam Okoro/)).toBeTruthy();
    fireEvent.click(within(resolved).getByRole("button", { name: "Reopen thread on “old question”" }));
    await waitFor(() => expect(mocks.reopen).toHaveBeenCalledWith({ threadId: "t4" }));
  });

  it("opens itself for a highlight selected in the editor", async () => {
    const page = meta();
    renderPanel(page, false);
    act(() => commentStore(page.id).requestOpen("t1"));
    await waitFor(() => expect(mocks.openPanel).toHaveBeenCalledWith("comments"));
    expect(commentStore(page.id).get().activeId).toBe("t1");
  });

  it("hides the new thread on a page in the trash", () => {
    const page = meta({ archivedAt: new Date() });
    renderPanel(page);
    act(() => commentStore(page.id).startDraft({ blockId: "b-1", quote: "Launch plan", anchorStart: null, anchorEnd: null }));
    expect(screen.queryByRole("region", { name: "New comment" })).toBeNull();
  });
});

describe("CommentAction", () => {
  afterEach(() => cleanup());

  it("needs text for a range and a block for a block comment", () => {
    render(<>
      <CommentAction pageId="p1" blockId={null} quote="" anchorStart="AAA=" anchorEnd="AAE=" />
      <CommentAction pageId="p1" blockId={null} quote="" anchorStart={null} anchorEnd={null} />
    </>);
    for (const button of screen.getAllByRole("button", { name: "Comment" })) expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("starts a block comment with no relative positions and calls onDone", () => {
    const onDone = vi.fn();
    render(<CommentAction pageId="p-block" blockId="b-3" quote="Risks" anchorStart={null} anchorEnd={null} onDone={onDone} />);
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    expect(commentStore("p-block").get().draft).toEqual({ blockId: "b-3", quote: "Risks", anchorStart: null, anchorEnd: null });
    expect(onDone).toHaveBeenCalled();
  });
});
