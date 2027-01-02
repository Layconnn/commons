import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChakraProvider } from "@chakra-ui/react";
import { uiSystem } from "@/lib/ui-system";

const mocks = vi.hoisted(() => ({
  replies: {} as Record<string, unknown[]>,
  loadedParents: new Set<string>(),
  replyHasNextPage: {} as Record<string, boolean>,
  replyErrors: {} as Record<string, { data: { code: string } }>,
  fetchNextPage: vi.fn(),
  remove: vi.fn(),
  update: vi.fn(),
  updateError: null as Error | null,
  removeError: null as Error | null,
}));

const pinMocks = vi.hoisted(() => ({ canPin: false, items: [] as Array<{ commentId: string; excerpt: string; author: string; pinnedBy: string | null }>, mutate: vi.fn() }));
// File uploads are covered in components/files; here they are switched off.
vi.mock("@/hooks/useAttachments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useAttachments")>()),
  useAttachmentConfig: () => ({ data: { enabled: false } }),
  useUploader: () => ({ items: [], notice: null, add: () => {}, remove: () => {}, retry: () => {}, reset: () => {}, attachmentIds: [], uploading: false, failed: false }),
}));
vi.mock("@/components/common/SaveButton", () => ({ SaveButton: () => null }));
vi.mock("@/hooks/usePins", () => ({
  usePinnedReplies: () => ({ data: { canPin: pinMocks.canPin, max: 3, items: pinMocks.items } }),
  useSetPin: () => ({ mutate: pinMocks.mutate, isPending: false }),
}));
vi.mock("@/hooks/useReactions", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useDiscussionReactions: () => ({ data: { discussion: [], comments: {} } }),
  useSetReaction: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/hooks/useComment", () => ({
  useCommentList: (_discussionId: string, parentId?: string, enabled = true) => {
    if (parentId && enabled) mocks.loadedParents.add(parentId);
    return {
      data: !parentId || mocks.loadedParents.has(parentId) ? { pages: [{ items: parentId ? mocks.replies[parentId] ?? [] : [] }] } : undefined,
      isLoading: false,
      error: parentId ? mocks.replyErrors[parentId] ?? null : null,
      hasNextPage: parentId ? mocks.replyHasNextPage[parentId] ?? false : false,
      isFetchingNextPage: false,
      isFetchNextPageError: false,
      fetchNextPage: mocks.fetchNextPage,
      refetch: vi.fn(),
    };
  },
  useCommentActions: () => ({
    update: { mutateAsync: mocks.update, isPending: false, get error() { return mocks.updateError; }, reset: () => { mocks.updateError = null; } },
    remove: { mutate: mocks.remove, reset: vi.fn(), isPending: false, get error() { return mocks.removeError; } },
  }),
}));
vi.mock("@/components/comment/CreateCommentForm", () => ({
  CreateCommentForm: ({ onCancel, active }: { onCancel: () => void; active: boolean }) => <div data-active={active}><label>Reply draft <input /></label><button type="button" onClick={onCancel}>Cancel draft</button></div>,
}));
// Open questions and promotion (signature depth FR-1, FR-4 to FR-7): the
// discussion's one question query, and the router the promote item uses.
const questionMocks = vi.hoisted(() => ({
  data: { questions: [] as Array<Record<string, unknown>>, promotions: [] as Array<Record<string, unknown>> },
  mark: vi.fn(), answer: vi.fn(), reopen: vi.fn(), push: vi.fn(),
  error: null as null | { data: { code: string }; message: string },
}));
vi.mock("@/hooks/useQuestions", () => ({
  useDiscussionQuestions: () => ({ data: questionMocks.data }),
  useQuestionActions: () => ({ mark: { mutate: questionMocks.mark }, answer: { mutate: questionMocks.answer }, reopen: { mutate: questionMocks.reopen } }),
  useQuestionError: () => questionMocks.error,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: questionMocks.push, replace: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/teams/teamMentionItems", () => ({ useTeamMentionItems: () => [], teamMentionHint: () => "" }));
vi.mock("@/hooks/useMentionMembers", () => ({
  useMentionMembers: () => ({ data: [], isFetching: false, isError: false, refetch: vi.fn() }),
}));

import { CommentList } from "@/components/comment/CommentList";
import type { useCommentList } from "@/hooks/useComment";

const discussionId = "c000000000000000000000001";
const workspaceId = "c000000000000000000000002";
const root = {
  id: "c000000000000000000000003",
  discussionId,
  parentCommentId: null,
  depth: 0,
  body: "Keep the setup context here. @maya can review this.",
  author: { id: "user-1", name: "Maya Chen", username: "maya" },
  createdAt: new Date("2026-10-01T10:00:00.000Z"),
  updatedAt: new Date("2026-10-01T10:00:00.000Z"),
};
const reply = {
  ...root,
  id: "c000000000000000000000004",
  parentCommentId: root.id,
  depth: 1,
  body: "The first command should include the database step.",
  author: { id: "user-2", name: null, username: "lina" },
};

function query(items: unknown[] = [root], overrides: Record<string, unknown> = {}) {
  return {
    data: { pages: [{ items }] },
    isLoading: false,
    error: null,
    hasNextPage: false,
    isFetchingNextPage: false,
    isFetchNextPageError: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
    ...overrides,
  } as unknown as ReturnType<typeof useCommentList>;
}

function view(items: unknown[] = [root], viewer = { id: "user-2", canAct: true, canManageOthers: false }) {
  return <ChakraProvider value={uiSystem}><CommentList discussionId={discussionId} workspaceId={workspaceId} viewer={viewer} query={query(items)} /></ChakraProvider>;
}

describe("CommentList", () => {
  beforeEach(() => {
    vi.stubGlobal("CSS", { escape: (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, "\\$&") });
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    mocks.replies = {};
    mocks.loadedParents = new Set();
    mocks.replyHasNextPage = {};
    mocks.replyErrors = {};
    mocks.fetchNextPage.mockReset();
    mocks.updateError = null;
    mocks.removeError = null;
    mocks.update.mockReset();
    mocks.remove.mockReset();
    questionMocks.data = { questions: [], promotions: [] };
    questionMocks.error = null;
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("renders full plain-text content and a real username in a nested reply", async () => {
    const user = userEvent.setup();
    mocks.replies[root.id] = [reply];
    render(view());

    expect(screen.getByText(/Keep the setup context here/)).toBeTruthy();
    expect(screen.getByText("@maya")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Check for replies" }));
    expect(screen.getByText(reply.body)).toBeTruthy();
    expect(screen.getByText("lina")).toBeTruthy();
  });

  it("names the reply target using the same username policy", async () => {
    const user = userEvent.setup();
    render(view([{ ...root, author: { ...root.author, name: null } }]));
    await user.click(screen.getByRole("button", { name: "Reply" }));
    expect(screen.getByText("Replying to maya")).toBeTruthy();
  });

  it("uses a safe reply target when the author is unavailable", async () => {
    const user = userEvent.setup();
    render(view([{ ...root, author: null }]));
    await user.click(screen.getByRole("button", { name: "Reply" }));
    expect(screen.getByText("Replying to Unavailable account")).toBeTruthy();
  });

  it("offers restrained discovery when child replies have not been queried", () => {
    render(view());
    expect(screen.getByRole("button", { name: "Check for replies" }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("No replies in this branch yet.")).toBeNull();
  });

  it("removes reply controls after confirming an empty branch and remembers that query result", async () => {
    const user = userEvent.setup();
    const rendered = render(view());
    await user.click(screen.getByRole("button", { name: "Check for replies" }));
    expect(screen.queryByRole("button", { name: /replies|thread/i })).toBeNull();
    expect(screen.queryByText("No replies in this branch yet.")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("No replies yet.");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Reply" })));
    rendered.rerender(view());
    expect(screen.queryByRole("button", { name: /replies|thread/i })).toBeNull();

    mocks.replies[root.id] = [reply];
    rendered.rerender(view());
    expect(screen.getByRole("button", { name: "Hide replies" })).toBeTruthy();
    expect(screen.getByText(reply.body)).toBeTruthy();
  });

  it("restores focus to the comment after an empty lookup for a read-only viewer", async () => {
    const user = userEvent.setup();
    render(view([root], { id: "user-2", canAct: false, canManageOthers: false }));
    await user.click(screen.getByRole("button", { name: "Check for replies" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("article", { name: "Comment by Maya Chen" })));
  });

  it("reads oldest first, with the page before above, and an open proposal at its own time", async () => {
    const user = userEvent.setup();
    const at = (id: string, day: string) => ({ ...root, id: `c00000000000000000000000${id}`, body: `Said on ${day}`, createdAt: new Date(`2026-10-${day}T10:00:00.000Z`) });
    const fetchNextPage = vi.fn().mockResolvedValue(undefined);
    // Newest page first, as the query gives them.
    const pages = query([], { data: { pages: [{ items: [at("5", "05"), at("4", "04")] }, { items: [at("3", "03")] }] }, hasNextPage: true, fetchNextPage });
    const { container, rerender } = render(<ChakraProvider value={uiSystem}><CommentList discussionId={discussionId} workspaceId={workspaceId} viewer={{ id: "user-2", canAct: true, canManageOthers: false }} query={pages} proposals={[{ id: "d1", question: "Ship it", createdAt: "2026-10-04T12:00:00.000Z" }]} /></ChakraProvider>);
    const order = [...container.querySelectorAll("button, article, section")].filter((item) => !item.closest("article") || item.tagName === "ARTICLE").map((item) => /Said on \d+|Show earlier replies|Ship it/.exec(item.textContent ?? "")?.[0]);
    expect(order).toEqual(["Show earlier replies", "Said on 03", "Said on 04", "Ship it", "Said on 05"]);
    await user.click(screen.getByRole("button", { name: "Show earlier replies" }));
    expect(fetchNextPage).toHaveBeenCalledOnce();

    // The button goes with the last page; the focus moves to the reply that was under it.
    rerender(<ChakraProvider value={uiSystem}><CommentList discussionId={discussionId} workspaceId={workspaceId} viewer={{ id: "user-2", canAct: true, canManageOthers: false }} query={query([], { data: { pages: [...pages.data!.pages, { items: [at("2", "02")] }] } })} /></ChakraProvider>);
    expect(screen.queryByRole("button", { name: "Show earlier replies" })).toBeNull();
    expect(document.activeElement?.textContent).toContain("Said on 03");
  });

  it("opens at the reply a link names, once the replies are there", async () => {
    window.location.hash = `#comment-${root.id}`;
    try {
      const rendered = render(<ChakraProvider value={uiSystem}><CommentList discussionId={discussionId} workspaceId={workspaceId} viewer={{ id: "user-2", canAct: true, canManageOthers: false }} query={query([], { data: undefined, isLoading: true })} /></ChakraProvider>);
      rendered.rerender(view());
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("article", { name: "Comment by Maya Chen" })));
    } finally {
      window.location.hash = "";
    }
  });

  it("keeps pagination available until an initially empty page yields replies", async () => {
    const user = userEvent.setup();
    mocks.replyHasNextPage[root.id] = true;
    const rendered = render(view());
    await user.click(screen.getByRole("button", { name: "Check for replies" }));
    expect(screen.getByRole("button", { name: "Close thread" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Show earlier replies" }));
    expect(mocks.fetchNextPage).toHaveBeenCalledOnce();

    mocks.replies[root.id] = [reply];
    mocks.replyHasNextPage[root.id] = false;
    rendered.rerender(view());
    expect(screen.getByText(reply.body)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Hide replies" }));
    expect(screen.getByRole("button", { name: "Show replies" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Show replies" }));
    expect(screen.getByText(reply.body)).toBeTruthy();
  });

  it("keeps a reply draft when its composer is closed and reopened", async () => {
    const user = userEvent.setup();
    render(view());
    await user.click(screen.getByRole("button", { name: "Reply" }));
    await user.type(screen.getByRole("textbox", { name: "Reply draft" }), "A draft worth keeping");
    await user.click(screen.getByRole("button", { name: "Cancel draft" }));
    expect(screen.getByRole("textbox", { name: "Reply draft", hidden: true }).closest("[hidden]")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Reply" }));
    expect(screen.getByRole("textbox", { name: "Reply draft" })).toHaveProperty("value", "A draft worth keeping");
  });

  it("collapses and expands an already loaded branch without discarding it", async () => {
    const user = userEvent.setup();
    mocks.replies[root.id] = [reply];
    render(view());
    await user.click(screen.getByRole("button", { name: "Check for replies" }));
    const content = screen.getByText(reply.body);
    await user.click(screen.getByRole("button", { name: "Hide replies" }));
    expect(content.closest("[hidden]")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Show replies" }));
    expect(screen.getByText(reply.body)).toBe(content);
  });

  it("propagates nested access denial and hides a reply form after access is lost", async () => {
    const user = userEvent.setup();
    const onAccessDenied = vi.fn();
    const viewer = { id: "user-2", canAct: true, canManageOthers: false };
    const rendered = render(<ChakraProvider value={uiSystem}><CommentList discussionId={discussionId} workspaceId={workspaceId} viewer={viewer} query={query()} onAccessDenied={onAccessDenied} /></ChakraProvider>);
    await user.click(screen.getByRole("button", { name: "Reply" }));
    expect(screen.getByRole("textbox", { name: "Reply draft" })).toBeTruthy();
    mocks.replyErrors[root.id] = { data: { code: "FORBIDDEN" } };
    rendered.rerender(<ChakraProvider value={uiSystem}><CommentList discussionId={discussionId} workspaceId={workspaceId} viewer={{ ...viewer, canAct: false }} query={query()} onAccessDenied={onAccessDenied} /></ChakraProvider>);
    expect(screen.queryByRole("textbox", { name: "Reply draft" })).toBeNull();
    await waitFor(() => expect(onAccessDenied).toHaveBeenCalled());
  });

  it("lets those who can pin pin or unpin a reply, and marks pinned replies", () => {
    pinMocks.canPin = true; pinMocks.items = []; pinMocks.mutate.mockReset();
    const rendered = render(view());
    fireEvent.click(screen.getByRole("button", { name: "Pin" }));
    expect(pinMocks.mutate).toHaveBeenCalledWith({ workspaceId: expect.any(String), commentId: root.id, pinned: true });
    pinMocks.items = [{ commentId: root.id, excerpt: "x", author: "Maya Chen", pinnedBy: "Sam" }];
    rendered.rerender(view());
    expect(screen.getByRole("button", { name: "Unpin" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getAllByText("Pinned").length).toBeGreaterThan(0);
    pinMocks.canPin = false; pinMocks.items = [];
    rendered.rerender(view());
    expect(screen.queryByRole("button", { name: /^(Pin|Unpin)$/ })).toBeNull();
  });

  it("offers a non-author member only Promote and allows author or manager actions", async () => {
    const user = userEvent.setup();
    const rendered = render(view());
    await user.click(screen.getByRole("button", { name: "Actions for comment by Maya Chen" }));
    expect(await screen.findByRole("menuitem", { name: "Promote to decision" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Edit comment" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Delete comment" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Mark as question" })).toBeNull();
    await user.keyboard("{Escape}");
    rendered.rerender(view([root], { id: "user-2", canAct: false, canManageOthers: false }));
    expect(screen.queryByRole("button", { name: "Actions for comment by Maya Chen" })).toBeNull();
    rendered.rerender(view([root], { id: "user-1", canAct: true, canManageOthers: false }));
    await user.click(screen.getByRole("button", { name: "Actions for comment by Maya Chen" }));
    expect(await screen.findByRole("menuitem", { name: "Edit comment" })).toBeTruthy();
    rendered.rerender(view([root], { id: "user-3", canAct: true, canManageOthers: true }));
    expect(screen.getByRole("button", { name: "Actions for comment by Maya Chen" })).toBeTruthy();
  });

  it("confirms deletion and keeps the original comment on edit cancel", async () => {
    const user = userEvent.setup();
    render(view([root], { id: "user-1", canAct: true, canManageOthers: false }));
    const trigger = screen.getByRole("button", { name: "Actions for comment by Maya Chen" });
    await user.click(trigger);
    await user.click(await screen.findByRole("menuitem", { name: "Edit comment" }));
    const field = screen.getByRole("textbox", { name: "Edit comment" });
    await user.clear(field);
    await user.type(field, "Changed draft");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText(/Keep the setup context here/)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Actions for comment by Maya Chen" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete comment" }));
    await user.click(within(await screen.findByRole("dialog", { name: "Delete this comment?" })).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.remove).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Actions for comment by Maya Chen" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete comment" }));
    await user.click(within(await screen.findByRole("dialog", { name: "Delete this comment?" })).getByRole("button", { name: "Delete comment" }));
    expect(mocks.remove).toHaveBeenCalledWith({ commentId: root.id }, expect.anything());
  });

  it("supports keyboard activation for reply, edit, and delete confirmation", async () => {
    const user = userEvent.setup();
    render(view([root], { id: "user-1", canAct: true, canManageOthers: false }));

    const replyButton = screen.getByRole("button", { name: "Reply" });
    replyButton.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("textbox", { name: "Reply draft" })).toBeTruthy();
    screen.getByRole("button", { name: "Cancel draft" }).focus();
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("textbox", { name: "Reply draft" })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(replyButton));

    const trigger = screen.getByRole("button", { name: "Actions for comment by Maya Chen" });
    trigger.focus();
    await user.keyboard("{Enter}");
    const editItem = await screen.findByRole("menuitem", { name: "Edit comment" });
    // The menu handles keys only once it has taken focus; on fast machines a key sent earlier is lost.
    await waitFor(() => expect(screen.getByRole("menu").contains(document.activeElement)).toBe(true));
    // Promote and Mark as question come first; arrow down to Edit.
    for (let step = 0; step < 5 && !editItem.hasAttribute("data-highlighted"); step += 1) await user.keyboard("{ArrowDown}");
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("textbox", { name: "Edit comment" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.getByText(/Keep the setup context here/)).toBeTruthy());
    const restoredTrigger = screen.getByRole("button", { name: "Actions for comment by Maya Chen" });
    await waitFor(() => expect(document.activeElement).toBe(restoredTrigger));

    await user.keyboard("{Enter}");
    const deleteItem = await screen.findByRole("menuitem", { name: "Delete comment" });
    await waitFor(() => expect(screen.getByRole("menu").contains(document.activeElement)).toBe(true));
    for (let step = 0; step < 5 && !deleteItem.hasAttribute("data-highlighted"); step += 1) await user.keyboard("{ArrowDown}");
    await user.keyboard("{Enter}");
    // It starts on Cancel, so a stray Enter deletes nothing.
    const dialog = await screen.findByRole("dialog", { name: "Delete this comment?" });
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" })));
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("validates an edit and preserves the draft after an update failure", async () => {
    const user = userEvent.setup();
    const failure = new Error("Internal server details");
    mocks.update.mockImplementation(async () => { mocks.updateError = failure; throw failure; });
    render(view([root], { id: "user-1", canAct: true, canManageOthers: false }));
    await user.click(screen.getByRole("button", { name: "Actions for comment by Maya Chen" }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit comment" }));
    const field = screen.getByRole("textbox", { name: "Edit comment" });
    await user.clear(field);
    await user.click(screen.getByRole("button", { name: "Save comment" }));
    expect(await screen.findByText("Write a reply or attach a file.")).toBeTruthy();
    expect(mocks.update).not.toHaveBeenCalled();
    await user.type(field, "Keep the setup path in one place.");
    await user.click(screen.getByRole("button", { name: "Save comment" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith({ commentId: root.id, body: "Keep the setup path in one place.", attachmentIds: [] }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Your changes could not be saved. Please try again.");
    expect(screen.queryByText("Internal server details")).toBeNull();
    expect(field).toHaveProperty("value", "Keep the setup path in one place.");
  });

  it("retains deep comment content without offering an unsupported ninth-level reply", () => {
    const longBody = `A long technical note\n${"x".repeat(300)}`;
    const deep = { ...root, depth: 8, body: longBody };
    const { container } = render(view([deep]));
    expect(container.textContent).toContain(longBody);
    expect(screen.queryByRole("button", { name: "Reply" })).toBeNull();
    expect(screen.queryByRole("button", { name: "View replies" })).toBeNull();
  });

  it("hides cached protected comments after access is denied", () => {
    render(<CommentList discussionId={discussionId} workspaceId={workspaceId} viewer={{ id: "user-1", canAct: false, canManageOthers: false }} query={query([root], { error: { data: { code: "FORBIDDEN" } } })} />);
    expect(screen.getByText("Conversation access restricted")).toBeTruthy();
    expect(screen.queryByText(/Keep the setup context here/)).toBeNull();
  });

  it("retries cursor pagination without losing the loaded comments", () => {
    const result = query([root], { hasNextPage: true, isFetchNextPageError: true, error: new Error("Temporary failure") });
    render(<ChakraProvider value={uiSystem}><CommentList discussionId={discussionId} workspaceId={workspaceId} viewer={{ id: "user-2", canAct: true, canManageOthers: false }} query={result} /></ChakraProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(result.fetchNextPage).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Keep the setup context here/)).toBeTruthy();
  });

  it("retries a background refresh while keeping previously loaded comments", () => {
    const result = query([root], { error: new Error("Temporary failure") });
    render(<ChakraProvider value={uiSystem}><CommentList discussionId={discussionId} workspaceId={workspaceId} viewer={{ id: "user-2", canAct: true, canManageOthers: false }} query={result} /></ChakraProvider>);
    expect(screen.getByText(/Keep the setup context here/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(result.refetch).toHaveBeenCalledTimes(1);
  });
  it("promotes a reply to the discussion's proposal form with the reply as its source", async () => {
    const user = userEvent.setup();
    render(view());
    await user.click(screen.getByRole("button", { name: "Actions for comment by Maya Chen" }));
    await user.click(await screen.findByRole("menuitem", { name: "Promote to decision" }));
    expect(questionMocks.push).toHaveBeenCalledWith(`/workspace/${workspaceId}/discussions/${discussionId}?fromComment=${root.id}#decision-proposal`, { scroll: false });
  });

  it("lets the author mark a question and shows its state and the promotion on the reply", async () => {
    const user = userEvent.setup();
    const rendered = render(view([root], { id: "user-1", canAct: true, canManageOthers: false }));
    await user.click(screen.getByRole("button", { name: "Actions for comment by Maya Chen" }));
    await user.click(await screen.findByRole("menuitem", { name: "Mark as question" }));
    expect(questionMocks.mark).toHaveBeenCalledWith({ workspaceId, commentId: root.id });

    questionMocks.data = {
      questions: [{ commentId: root.id, askerId: "user-1", excerpt: "Keep the setup context here.", askerLabel: "Maya Chen", answer: null, answeredAt: null, canAnswer: true, canReopen: false }],
      promotions: [{ commentId: root.id, decisionId: "c000000000000000000000009", question: "Keep setup notes in the repo", status: "PROPOSED" }],
    };
    rendered.rerender(view([root], { id: "user-1", canAct: true, canManageOthers: false }));
    expect(screen.getByText("Question · Open")).toBeTruthy();
    // While it is open, the proposal stands under the reply it came from (arch redesign FR-28).
    const card = screen.getByRole("region", { name: "Keep setup notes in the repo" });
    expect(card.textContent).toContain("A decision was proposed from this message");
    expect(within(card).getByRole("link", { name: "Open the proposal" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/decisions/c000000000000000000000009`);
    expect(screen.queryByText("Promoted to a decision")).toBeNull();

    // Once decided, a line on the reply names it instead.
    questionMocks.data = { ...questionMocks.data, promotions: [{ ...questionMocks.data.promotions[0], status: "DECIDED" }] };
    rendered.rerender(view([root], { id: "user-1", canAct: true, canManageOthers: false }));
    expect(screen.queryByRole("region", { name: "Keep setup notes in the repo" })).toBeNull();
    expect(screen.getByText("Promoted to a decision")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Keep setup notes in the repo" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/decisions/c000000000000000000000009`);
  });

  it("says when a question's answering reply or proposal was deleted", () => {
    const answered = { commentId: root.id, askerId: "user-1", excerpt: "Keep the setup context here.", askerLabel: "Maya Chen", answeredAt: new Date(), canAnswer: false, canReopen: false };
    questionMocks.data = { questions: [{ ...answered, answer: { kind: "removed" } }], promotions: [] };
    const rendered = render(view());
    expect(screen.getByText("Question · Answered")).toBeTruthy();
    expect(screen.getByText("The answer was deleted")).toBeTruthy();
    questionMocks.data = { questions: [{ ...answered, answer: { kind: "decision", decision: null } }], promotions: [] };
    rendered.rerender(view());
    expect(screen.getByText("Answered by a decision")).toBeTruthy();
    expect(screen.getByText("The proposal was deleted")).toBeTruthy();
  });

  it("marks a reply as the answer to the question it replies to, and says when that fails", async () => {
    const user = userEvent.setup();
    mocks.replies[root.id] = [reply];
    questionMocks.data = {
      questions: [{ commentId: root.id, askerId: "user-1", excerpt: "Keep the setup context here.", askerLabel: "Maya Chen", answer: null, answeredAt: null, canAnswer: true, canReopen: false }],
      promotions: [],
    };
    const rendered = render(view([root], { id: "user-1", canAct: true, canManageOthers: false }));
    await user.click(screen.getByRole("button", { name: "Check for replies" }));
    await user.click(screen.getByRole("button", { name: "Actions for comment by lina" }));
    await user.click(await screen.findByRole("menuitem", { name: "Mark as answer" }));
    expect(questionMocks.answer).toHaveBeenCalledWith({ workspaceId, questionCommentId: root.id, answerCommentId: reply.id });

    questionMocks.error = { data: { code: "CONFLICT" }, message: "This question is already answered. Reopen it to choose another answer." };
    rendered.rerender(view([root], { id: "user-1", canAct: true, canManageOthers: false }));
    expect(screen.getAllByText("This question is already answered. Reopen it to choose another answer.")[0]!.getAttribute("role")).toBe("alert");
  });

  it("shows an answered question with its answer and lets the asker reopen it", async () => {
    const user = userEvent.setup();
    questionMocks.data = {
      questions: [{ commentId: root.id, askerId: "user-1", excerpt: "Keep the setup context here.", askerLabel: "Maya Chen", answer: { kind: "comment", commentId: reply.id }, answeredAt: new Date(), canAnswer: false, canReopen: true }],
      promotions: [],
    };
    render(view([root], { id: "user-1", canAct: true, canManageOthers: false }));
    expect(screen.getByText("Question · Answered")).toBeTruthy();
    expect(screen.getByRole("link", { name: "See the answer" }).getAttribute("href")).toBe(`#comment-${reply.id}`);
    await user.click(screen.getByRole("button", { name: "Actions for comment by Maya Chen" }));
    expect(screen.queryByRole("menuitem", { name: "Mark as question" })).toBeNull();
    await user.click(await screen.findByRole("menuitem", { name: "Reopen question" }));
    expect(questionMocks.reopen).toHaveBeenCalledWith({ workspaceId, commentId: root.id });
  });
});
