import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mocks = vi.hoisted(() => ({
  fallbackSend: vi.fn(),
  addMembers: vi.fn(),
}));

vi.mock("@/hooks/useAttachments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useAttachments")>()),
  useAttachmentConfig: () => ({ data: { enabled: false } }),
  useUploader: () => ({ items: [], notice: null, add: () => {}, remove: () => {}, retry: () => {}, reset: () => {}, attachmentIds: [], uploading: false, failed: false }),
}));
vi.mock("@/components/teams/teamMentionItems", () => ({ useTeamMentionItems: () => [], teamMentionHint: () => "" }));
vi.mock("@/hooks/useMentionMembers", () => ({
  useMentionMembers: () => ({ data: [], isFetching: false, isError: false, refetch: vi.fn() }),
}));
// Row 7's control is tested in components/scheduling.
vi.mock("@/components/poll/PollButton", () => ({ PollButton: () => null }));
vi.mock("@/components/scheduling/SendLaterButton", () => ({ SendLaterButton: () => null }));
const typing = vi.hoisted(() => ({ onInput: vi.fn(), onSent: vi.fn() }));
vi.mock("@/hooks/useTypingEmitter", () => ({ useTypingEmitter: () => typing }));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    message: { send: { useMutation: () => ({ mutate: mocks.fallbackSend, isPending: false }) } },
    channel: { addMembers: { useMutation: () => ({ mutate: mocks.addMembers, isPending: false, error: null, reset: vi.fn() }) } },
  },
}));

import { ConversationContext, type ConversationStore } from "@/hooks/useConversation";
import { Composer } from "./Composer";

const workspaceId = "c000000000000000000000001";
const conversationId = "c000000000000000000000002";

function store(extra: Partial<ConversationStore> = {}): ConversationStore {
  return {
    send: vi.fn(async () => null), replyTo: null, setReplyTo: vi.fn(), setEditingId: vi.fn(), lastOwnId: "c000000000000000000000009",
    notices: null, dismissNotices: vi.fn(), ...extra,
  } as unknown as ConversationStore;
}

const view = (value: ConversationStore | null) => <ConversationContext.Provider value={value}>
  <Composer workspaceId={workspaceId} conversationId={conversationId} kind="PUBLIC_CHANNEL" label="#design" />
</ConversationContext.Provider>;

describe("Composer", () => {
  beforeEach(() => {
    mocks.fallbackSend.mockReset();
    mocks.addMembers.mockReset();
    sessionStorage.clear();
  });
  afterEach(cleanup);

  it("sends on Enter, keeps Shift+Enter for a new line, and clears at once", async () => {
    const user = userEvent.setup();
    const value = store();
    render(view(value));
    const field = screen.getByRole("textbox", { name: "Message #design" });
    await user.type(field, "Hello{Shift>}{Enter}{/Shift}team");
    expect(value.send).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(value.send).toHaveBeenCalledWith({ body: "Hello\nteam", replyTo: null, attachmentIds: [], attachments: [] });
    await waitFor(() => expect((field as HTMLTextAreaElement).value).toBe(""));
    // Typing notices while typing, and a fresh start after the send (H3 FR-33).
    expect(typing.onInput).toHaveBeenCalled();
    expect(typing.onSent).toHaveBeenCalled();
  });

  it("does not send an empty message", async () => {
    const user = userEvent.setup();
    const value = store();
    render(view(value));
    await user.type(screen.getByRole("textbox", { name: "Message #design" }), "   {Enter}");
    expect(value.send).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "Send message" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("edits your last message with Up in an empty composer", async () => {
    const user = userEvent.setup();
    const value = store();
    render(view(value));
    await user.click(screen.getByRole("textbox", { name: "Message #design" }));
    await user.keyboard("{ArrowUp}");
    expect(value.setEditingId).toHaveBeenCalledWith("c000000000000000000000009");
  });

  it("shows what a reply quotes, and Escape cancels it", async () => {
    const user = userEvent.setup();
    const replyTo = { id: "c000000000000000000000005", author: { id: "u1", label: "Sam Okoro", username: "sam", avatarKey: null }, body: "Ship Friday?" };
    const value = store({ replyTo: replyTo as unknown as ConversationStore["replyTo"] });
    render(view(value));
    expect(screen.getByText(/Replying to/).textContent).toContain("Sam Okoro");
    await user.click(screen.getByRole("textbox", { name: "Message #design" }));
    await user.keyboard("{Escape}");
    expect(value.setReplyTo).toHaveBeenCalledWith(null);
  });

  it("asks to add a mentioned member who is not in the channel (FR-23)", async () => {
    const user = userEvent.setup();
    const value = store({ notices: { notInConversation: [{ id: "u-ada", label: "Ada Lovelace", username: "ada", avatarKey: null }], cannotSee: [] } });
    render(view(value));
    expect(screen.getByText("Ada Lovelace isn't in #design. Add them?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(mocks.addMembers).toHaveBeenCalledWith({ workspaceId, conversationId, userIds: ["u-ada"] }, expect.anything());
    await user.click(screen.getByRole("button", { name: "Don't add" }));
    expect(value.dismissNotices).toHaveBeenCalled();
  });

  it("keeps the unsent draft for the conversation", async () => {
    const user = userEvent.setup();
    const rendered = render(view(store()));
    await user.type(screen.getByRole("textbox", { name: "Message #design" }), "Half a thought");
    rendered.unmount();
    render(view(store()));
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Message #design" }) as HTMLTextAreaElement).value).toBe("Half a thought"));
  });

  it("sends directly when no conversation store is around", async () => {
    const user = userEvent.setup();
    render(view(null));
    await user.type(screen.getByRole("textbox", { name: "Message #design" }), "Standalone{Enter}");
    expect(mocks.fallbackSend).toHaveBeenCalledWith(expect.objectContaining({ workspaceId, conversationId, body: "Standalone" }), expect.anything());
  });
});
