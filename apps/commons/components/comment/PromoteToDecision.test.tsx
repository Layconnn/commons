import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  search: "",
  push: vi.fn(),
  replace: vi.fn(),
  create: vi.fn(),
  comment: { data: undefined as undefined | Record<string, unknown>, error: null as null | { data: { code: string } } },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: { comment: { getById: { useQuery: () => mocks.comment } } },
}));
vi.mock("@/hooks/useTeams", () => ({ useTeams: () => ({ data: [] }), useTeamById: () => null, teamError: () => null }));
vi.mock("@/hooks/useAttachments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useAttachments")>()),
  useAttachmentConfig: () => ({ data: { enabled: false } }),
  useUploader: () => ({ items: [], notice: null, add: () => {}, remove: () => {}, retry: () => {}, reset: () => {}, attachmentIds: [], uploading: false, failed: false }),
}));
// Decision checks (H6 row 6) have their own tests in components/intelligence/checks.
vi.mock("@/components/intelligence/checks/SimilarDecisions", () => ({ SimilarDecisionsForForm: () => null }));
vi.mock("@/components/intelligence/checks/DecisionChecks", () => ({ DecisionChecks: () => null }));
vi.mock("@/components/intelligence/checks/useDecisionCheck", () => ({
  useDecisionCheck: () => ({ run: async (_draft: unknown, submit: (check?: unknown) => unknown) => { await submit(undefined); }, checking: false, status: null, dialog: null }),
}));
vi.mock("@/hooks/useDecision", () => ({
  useDecisionActions: () => ({ create: { mutateAsync: mocks.create, isPending: false, error: null } }),
}));

import {
  PromoteSelectionBar,
  cleanQuote,
  promoteHref,
  promotionQuestion,
  readPromotionSource,
  selectedCommentText,
} from "@/components/comment/PromoteToDecision";
import { CreateDecisionForm } from "@/components/decision/CreateDecisionForm";

const workspaceId = "c000000000000000000000001";
const discussionId = "c000000000000000000000002";
const commentId = "c000000000000000000000003";
const replyId = "c000000000000000000000004";

// A thread as CommentList renders it: each reply's text in an `.md` block
// inside its article, nested replies in the item after the article.
function thread() {
  document.body.innerHTML = `
    <article><div class="md"><p id="discussion-body">The discussion's own text.</p></div></article>
    <ul aria-label="Replies">
      <li data-live-id="${commentId}">
        <article><span id="author">Maya Chen</span><div class="md"><p id="root-text">Ship on Tuesday instead of Friday.</p></div></article>
        <ul><li data-live-id="${replyId}"><article><div class="md"><p id="reply-text">Agreed, Tuesday.</p></div></article></li></ul>
      </li>
    </ul>`;
}

function select(startId: string, start: number, endId: string, end: number) {
  const range = document.createRange();
  range.setStart(document.getElementById(startId)!.firstChild!, start);
  range.setEnd(document.getElementById(endId)!.firstChild!, end);
  const selection = document.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  return selection;
}

describe("promote to decision: the source in the address", () => {
  it("reads a reply and an optional quote, dropping malformed values", () => {
    expect(readPromotionSource(new URLSearchParams({ fromComment: commentId, quote: "  Ship   on\n Tuesday " }))).toEqual({ commentId, quote: "Ship on\nTuesday" });
    expect(readPromotionSource(new URLSearchParams({ fromComment: commentId, quote: "Ship   on Tuesday" }))).toEqual({ commentId, quote: "Ship on Tuesday" });
    expect(readPromotionSource(new URLSearchParams({ fromComment: commentId }))).toEqual({ commentId, quote: null });
    expect(readPromotionSource(new URLSearchParams({ fromComment: commentId, quote: "x".repeat(1001) }))).toEqual({ commentId, quote: null });
    expect(readPromotionSource(new URLSearchParams({ fromComment: "not-an-id" }))).toBeNull();
    expect(readPromotionSource(new URLSearchParams())).toBeNull();
    expect(readPromotionSource(null)).toBeNull();
  });

  it("writes the address the form reads", () => {
    expect(promoteHref(workspaceId, discussionId, commentId)).toBe(`/workspace/${workspaceId}/discussions/${discussionId}?fromComment=${commentId}#decision-proposal`);
    const href = promoteHref(workspaceId, discussionId, commentId, "Ship & go?");
    expect(readPromotionSource(new URL(href, "https://commons.test").searchParams)).toEqual({ commentId, quote: "Ship & go?" });
  });

  it("prefills the question from the first line, up to 240 characters", () => {
    expect(promotionQuestion("\n  Should we   ship Friday?  \nMore context.")).toBe("Should we ship Friday?");
    const long = promotionQuestion("a".repeat(300));
    expect(long).toHaveLength(240);
    expect(long.endsWith("…")).toBe(true);
    expect(cleanQuote(" a \n\n  b ")).toBe("a\nb");
  });
});

describe("promote selection", () => {
  beforeEach(() => { thread(); mocks.push.mockReset(); });
  afterEach(() => { cleanup(); document.body.innerHTML = ""; });

  it("finds a selection inside one reply's text", () => {
    expect(selectedCommentText(select("root-text", 8, "root-text", 15))).toMatchObject({ commentId, text: "Tuesday" });
    expect(selectedCommentText(select("reply-text", 0, "reply-text", 7))).toMatchObject({ commentId: replyId, text: "Agreed," });
  });

  it("offers nothing for selections across replies, outside replies, empty or too long", () => {
    expect(selectedCommentText(select("root-text", 0, "reply-text", 5))).toBeNull();
    expect(selectedCommentText(select("discussion-body", 0, "discussion-body", 10))).toBeNull();
    expect(selectedCommentText(select("author", 0, "author", 4))).toBeNull();
    expect(selectedCommentText(select("root-text", 4, "root-text", 4))).toBeNull();
    document.getElementById("root-text")!.textContent = "y".repeat(1200);
    expect(selectedCommentText(select("root-text", 0, "root-text", 1100))).toBeNull();
  });

  it("shows a Promote selection bar that opens the form with the quote", async () => {
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { callback(0); return 0; });
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(<PromoteSelectionBar workspaceId={workspaceId} discussionId={discussionId} />, { container: host });
    expect(screen.queryByRole("toolbar")).toBeNull();
    act(() => { select("root-text", 8, "root-text", 15); document.dispatchEvent(new Event("selectionchange")); });
    const button = await screen.findByRole("button", { name: "Promote selection" });
    fireEvent.click(button);
    expect(mocks.push).toHaveBeenCalledWith(promoteHref(workspaceId, discussionId, commentId, "Tuesday"), { scroll: false });
    expect(screen.queryByRole("toolbar")).toBeNull();
    // A selection across replies hides it.
    act(() => { select("root-text", 0, "reply-text", 5); document.dispatchEvent(new Event("selectionchange")); });
    expect(screen.queryByRole("toolbar")).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe("the proposal form with a promoted source", () => {
  beforeEach(() => {
    mocks.search = "";
    mocks.create.mockReset();
    mocks.replace.mockReset();
    mocks.comment = {
      data: { id: commentId, body: "Should we ship on Friday?\nWeekend support is thin.", author: { id: "user-1", name: "Maya Chen", username: "maya" }, createdAt: new Date("2026-12-20T10:00:00Z") },
      error: null,
    };
  });
  afterEach(() => cleanup());

  const form = () => render(<CreateDecisionForm workspaceId={workspaceId} discussionId={discussionId} discussionTitle="Release plan" onCancel={vi.fn()} />);

  it("quotes the selection, prefills the question and sends the source", async () => {
    mocks.search = new URLSearchParams({ fromComment: commentId, quote: "ship on Friday" }).toString();
    mocks.create.mockResolvedValue({ id: "c000000000000000000000009" });
    form();
    const source = screen.getByRole("figure", { name: "Source of this proposal" });
    expect(source.textContent).toContain("From a comment by Maya Chen");
    expect(source.querySelector("blockquote")!.textContent).toBe("ship on Friday");
    await waitFor(() => expect((screen.getByLabelText("Decision question") as HTMLInputElement).value).toBe("ship on Friday"));
    fireEvent.click(screen.getByRole("button", { name: "Save proposal" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create.mock.calls[0][0]).toMatchObject({ sourceDiscussionId: discussionId, sourceCommentId: commentId, sourceQuote: "ship on Friday", question: "ship on Friday" });
  });

  it("quotes the whole reply without a selection and lets the server keep its text", async () => {
    mocks.search = new URLSearchParams({ fromComment: commentId }).toString();
    mocks.create.mockResolvedValue({ id: "c000000000000000000000009" });
    form();
    await waitFor(() => expect((screen.getByLabelText("Decision question") as HTMLInputElement).value).toBe("Should we ship on Friday?"));
    fireEvent.click(screen.getByRole("button", { name: "Save proposal" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create.mock.calls[0][0].sourceCommentId).toBe(commentId);
    expect(mocks.create.mock.calls[0][0]).not.toHaveProperty("sourceQuote");
  });

  it("keeps what the member typed and can drop the source", () => {
    mocks.search = new URLSearchParams({ fromComment: commentId, quote: "ship on Friday" }).toString();
    form();
    fireEvent.change(screen.getByLabelText("Decision question"), { target: { value: "Typed by hand" } });
    fireEvent.click(screen.getByRole("button", { name: "Remove source" }));
    expect(screen.queryByRole("figure", { name: "Source of this proposal" })).toBeNull();
    expect((screen.getByLabelText("Decision question") as HTMLInputElement).value).toBe("Typed by hand");
  });

  it("says when the reply is gone", () => {
    mocks.search = new URLSearchParams({ fromComment: commentId }).toString();
    mocks.comment = { data: undefined, error: { data: { code: "NOT_FOUND" } } };
    form();
    expect(screen.getByText(/The reply you chose is no longer available/).closest("p")!.getAttribute("role")).toBe("alert");
  });

  it("has no source block without a promotion", () => {
    form();
    expect(screen.queryByRole("figure", { name: "Source of this proposal" })).toBeNull();
  });
});
