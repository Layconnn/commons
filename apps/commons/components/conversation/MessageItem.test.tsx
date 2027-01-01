import { ChakraProvider } from "@chakra-ui/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { MessageItem as MessageData } from "@repo/validators/message";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  edit: vi.fn(),
  remove: vi.fn(),
  markUnread: vi.fn(),
  react: vi.fn(),
}));

vi.mock("@/components/intelligence/draft/DraftDecisionAction", () => ({ DraftDecisionAction: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push, replace: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/hooks/useWorkspace", () => ({ useWorkspaceDetail: () => ({ data: { name: "Acme", viewerRole: "MEMBER" } }) }));
// Row 7's control is tested in components/scheduling.
vi.mock("@/components/poll/PollCard", () => ({ PollCard: () => null }));
vi.mock("@/components/scheduling/RemindMeItem", () => ({ RemindMeItem: () => null }));
vi.mock("@/lib/trpc/api-client", () => {
  const mutation = (fn: (input: unknown) => void) => () => ({ mutate: fn, reset: vi.fn(), isPending: false, error: null });
  return {
    trpc: {
      message: {
        edit: { useMutation: mutation((input) => mocks.edit(input)) },
        delete: { useMutation: mutation((input) => mocks.remove(input)) },
        react: { useMutation: mutation((input) => mocks.react(input)) },
        moveToDiscussion: { useMutation: mutation(vi.fn()) },
        history: { useQuery: () => ({ data: [], isLoading: false, error: null }) },
      },
      conversation: { markUnread: { useMutation: mutation((input) => mocks.markUnread(input)) } },
    },
  };
});

import { uiSystem } from "@/lib/ui-system";

// Chakra's menu measures itself; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
import { ConversationContext, type ConversationStore } from "@/hooks/useConversation";
import { MessageItem } from "./MessageItem";

const workspaceId = "c000000000000000000000001";
const ada = { id: "u-ada", label: "Ada Lovelace", username: "ada", avatarKey: null };
const sam = { id: "u-sam", label: "Sam Okoro", username: "sam", avatarKey: null };

function message(extra: Partial<MessageData> = {}): MessageData {
  return {
    id: "c000000000000000000000010", conversationId: "c000000000000000000000020", workspaceId, kind: "USER", author: sam,
    body: "Ship on **Friday**?", metadata: null, replyTo: null, reactions: [], attachments: [], pollId: null, promotedDecision: null,
    createdAt: new Date("2026-12-31T10:00:00"), editedAt: null, deletedAt: null, clientNonce: null, ...extra,
  };
}

function store(extra: Partial<ConversationStore> = {}): ConversationStore {
  return {
    workspaceId, conversationId: "c000000000000000000000020", label: "#design", viewerId: ada.id, messages: [], pending: [],
    remember: vi.fn(), setReplyTo: vi.fn(), setEditingId: vi.fn(), editingId: null, holdReading: vi.fn(), replyTo: null,
    ...extra,
  } as unknown as ConversationStore;
}

function view(data: MessageData, options: { canManage?: boolean; kind?: "PUBLIC_CHANNEL" | "DIRECT"; value?: ConversationStore } = {}) {
  return <ChakraProvider value={uiSystem}>
    <ConversationContext.Provider value={options.value ?? store()}>
      <MessageItem workspaceId={workspaceId} conversationKind={options.kind ?? "PUBLIC_CHANNEL"} message={data} grouped={false} viewerId={ada.id} canManage={options.canManage ?? false} participant canPost />
    </ConversationContext.Provider>
  </ChakraProvider>;
}

describe("MessageItem", () => {
  beforeEach(() => { for (const fn of Object.values(mocks)) fn.mockReset(); });
  afterEach(cleanup);

  it("shows the author, time, Markdown body, edited marker, quote, reactions and promotion", () => {
    render(view(message({
      editedAt: new Date(),
      replyTo: { id: "c000000000000000000000011", authorLabel: "Ada Lovelace", preview: "", deleted: true },
      reactions: [{ emoji: "👍", count: 2, mine: true, people: ["You", "Lin"] }],
      promotedDecision: { id: "c000000000000000000000030", question: "Ship on Friday" },
    })));
    const article = screen.getByRole("article", { name: /^Message from Sam Okoro at / });
    expect(article.textContent).toContain("Sam Okoro");
    expect(screen.getByText("Friday").tagName).toBe("STRONG");
    expect(screen.getByRole("button", { name: /^\(edited\)/ }).textContent).toContain("show edit history");
    expect(screen.getByText("Original message deleted")).toBeTruthy();
    expect(screen.getByRole("button", { name: "thumbs up 2, you reacted. You and Lin" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("link", { name: "Ship on Friday" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/decisions/c000000000000000000000030`);
  });

  it("reads 'This message was deleted.' with no actions once deleted", () => {
    render(view(message({ body: "", deletedAt: new Date() })));
    expect(screen.getByText("This message was deleted.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Actions for message/ })).toBeNull();
  });

  it("renders a system line as one sentence with its link", () => {
    render(view(message({ kind: "SYSTEM", body: "Sam started a discussion: Launch plan", metadata: { action: "discussion_started", discussionId: "c000000000000000000000040", title: "Launch plan" } })));
    expect(screen.getByText(/Sam started a discussion: Launch plan/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open discussion" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/discussions/c000000000000000000000040`);
    expect(screen.queryByRole("article")).toBeNull();
  });

  it("offers Edit and Delete on your own message, and Promote, Move and Mark unread on any", async () => {
    const user = userEvent.setup();
    const value = store();
    render(view(message({ author: ada }), { value }));
    await user.click(screen.getByRole("button", { name: "Actions for message from Ada Lovelace" }));
    expect(await screen.findByRole("menuitem", { name: "Edit message" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Delete message" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Promote to decision" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Move to a discussion" })).toBeTruthy();
    await user.click(screen.getByRole("menuitem", { name: "Edit message" }));
    expect(value.setEditingId).toHaveBeenCalledWith("c000000000000000000000010");
  });

  it("hides Delete on someone else's message unless a manager is in a channel", async () => {
    const user = userEvent.setup();
    const rendered = render(view(message()));
    await user.click(screen.getByRole("button", { name: "Actions for message from Sam Okoro" }));
    expect(await screen.findByRole("menuitem", { name: "Mark unread" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Delete message" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Edit message" })).toBeNull();
    await user.keyboard("{Escape}");
    rendered.unmount();

    render(view(message(), { canManage: true }));
    await user.click(screen.getByRole("button", { name: "Actions for message from Sam Okoro" }));
    expect(await screen.findByRole("menuitem", { name: "Delete message" })).toBeTruthy();
  });

  it("promotes through the proposal form's address, and marks unread from the message", async () => {
    const user = userEvent.setup();
    const value = store();
    render(view(message(), { value }));
    await user.click(screen.getByRole("button", { name: "Actions for message from Sam Okoro" }));
    await user.click(await screen.findByRole("menuitem", { name: "Promote to decision" }));
    expect(mocks.push).toHaveBeenCalledWith(`/workspace/${workspaceId}/c/c000000000000000000000020?fromMessage=c000000000000000000000010`, { scroll: false });
    await user.click(screen.getByRole("button", { name: "Actions for message from Sam Okoro" }));
    await user.click(await screen.findByRole("menuitem", { name: "Mark unread" }));
    expect(mocks.markUnread).toHaveBeenCalledWith({ workspaceId, conversationId: "c000000000000000000000020", messageId: "c000000000000000000000010" });
  });

  it("edits in place: Enter saves, Escape cancels", async () => {
    const user = userEvent.setup();
    const value = store({ editingId: "c000000000000000000000010" });
    render(view(message({ author: ada, body: "Ship Friday" }), { value }));
    const field = await screen.findByRole("textbox", { name: "Edit message" });
    await waitFor(() => expect((field as HTMLTextAreaElement).value).toBe("Ship Friday"));
    await user.type(field, " at noon{Enter}");
    expect(mocks.edit).toHaveBeenCalledWith({ workspaceId, messageId: "c000000000000000000000010", body: "Ship Friday at noon" });
    await user.keyboard("{Escape}");
    expect(value.setEditingId).toHaveBeenCalledWith(null);
  });

  it("reacts from the picker and replies from the toolbar", async () => {
    const user = userEvent.setup();
    const value = store();
    render(view(message(), { value }));
    await user.click(screen.getByRole("button", { name: "Add reaction" }));
    await user.click(screen.getByRole("menuitemcheckbox", { name: "React with rocket" }));
    expect(mocks.react).toHaveBeenCalledWith({ workspaceId, messageId: "c000000000000000000000010", emoji: "🚀" });
    await user.click(screen.getByRole("button", { name: "Reply to Sam Okoro" }));
    expect(value.setReplyTo).toHaveBeenCalled();
  });
});
