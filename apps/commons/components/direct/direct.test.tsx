import { ChakraProvider } from "@chakra-ui/react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ConversationDetail, ConversationSummary } from "@repo/validators/conversation";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { encodeDraftKey } from "@/lib/realtime/codecs";
import { uiSystem } from "@/lib/ui-system";

// Direct messages on the client (real time FRD, F4, FR-11 to FR-15).

const W = "c000000000000000000000001";
const ADA = "c0000000000000000000000a1";
const SAM = "c0000000000000000000000b2";
const LIN = "c0000000000000000000000c3";
const ME = "c0000000000000000000000d4";

type Mutation = { mutate: ReturnType<typeof vi.fn>; reset: ReturnType<typeof vi.fn>; isPending: boolean; error: unknown; options?: { onSuccess?: (data: unknown, input: unknown) => void } };
const mutation = (): Mutation => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null });
const mocks = vi.hoisted(() => ({
  pathname: "/workspace/c000000000000000000000001",
  push: vi.fn(),
  replace: vi.fn(),
  list: { data: undefined as unknown, isLoading: false, error: null as unknown },
  candidates: { data: undefined as unknown, isLoading: false, error: null as unknown },
  candidateInputs: [] as unknown[],
  mutations: {} as Record<string, Mutation>,
}));

// Presence has its own tests (components/presence).
vi.mock("@/components/presence/PresenceDot", () => ({ PresenceDot: () => null }));
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
}));
vi.mock("@/lib/trpc/api-client", () => {
  const useMutation = (name: string) => (options?: Mutation["options"]) => {
    const current = mocks.mutations[name]!;
    current.options = options;
    return current;
  };
  return {
    trpc: {
      useUtils: () => ({ conversation: { list: { setData: vi.fn(), invalidate: vi.fn() } } }),
      conversation: { list: { useQuery: () => mocks.list }, hide: { useMutation: useMutation("hide") } },
      direct: {
        open: { useMutation: useMutation("open") },
        sendFirst: { useMutation: useMutation("sendFirst") },
        leave: { useMutation: useMutation("leave") },
        candidates: { useQuery: (input: unknown) => { mocks.candidateInputs.push(input); return mocks.candidates; } },
      },
    },
  };
});

import { DirectDraft } from "./DirectDraft";
import { DirectHeader } from "./DirectHeader";
import { DirectMessagesNav } from "./DirectMessagesNav";
import { MessageButton } from "./MessageButton";
import { NewMessageDialog } from "./NewMessageDialog";
import { directConversations, directError } from "./useDirect";

const person = (id: string, label: string, username: string) => ({ id, label, username, avatarKey: null });
const ada = person(ADA, "Ada Lovelace", "ada");
const sam = person(SAM, "Sam Okoro", "sam");
const lin = person(LIN, "Lin Wei", "lin");

function summary(overrides: Partial<ConversationSummary>): ConversationSummary {
  return {
    id: "c0000000000000000000conv1", workspaceId: W, kind: "DIRECT", name: null, label: "Ada Lovelace", isGeneral: false, archived: false,
    memberCount: 2, lastMessageAt: new Date("2026-12-31T09:00:00Z"), unreadCount: 0, mentionCount: 0, notifyLevel: "ALL",
    participants: [ada], self: false, ...overrides,
  };
}

function detail(overrides: Partial<ConversationDetail>): ConversationDetail {
  return {
    ...summary({}), topic: null, description: null, createdByLabel: "Ada Lovelace", createdAt: new Date("2026-12-31T08:00:00Z"), archivedAt: null,
    participant: true, lastReadAt: null,
    can: { post: true, join: false, leave: false, addPeople: false, removePeople: false, rename: false, editTopic: false, archive: false },
    ...overrides,
  };
}

const withChakra = (node: React.ReactNode) => <ChakraProvider value={uiSystem}>{node}</ChakraProvider>;

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  mocks.mutations = { open: mutation(), sendFirst: mutation(), hide: mutation(), leave: mutation() };
  mocks.list = { data: undefined, isLoading: false, error: null };
  mocks.candidates = { data: undefined, isLoading: false, error: null };
  mocks.candidateInputs = [];
});
afterEach(() => { cleanup(); mocks.push.mockReset(); mocks.replace.mockReset(); mocks.pathname = `/workspace/${W}`; });

describe("directConversations", () => {
  it("keeps direct and group messages that have a message, newest first (FR-14)", () => {
    const older = summary({ id: "a", lastMessageAt: new Date("2026-12-30T09:00:00Z") });
    const newer = summary({ id: "b", kind: "GROUP", lastMessageAt: new Date("2026-12-31T10:00:00Z") });
    const empty = summary({ id: "c", lastMessageAt: null });
    const channel = summary({ id: "d", kind: "PUBLIC_CHANNEL", name: "general", label: "#general" });
    expect(directConversations([older, empty, channel, newer]).map((item) => item.id)).toEqual(["b", "a"]);
    expect(directConversations(undefined)).toEqual([]);
  });

  it("shows the server's words for people problems and plain words otherwise", () => {
    const notFound = Object.assign(new Error("Someone you chose isn't in this workspace."), { data: { code: "NOT_FOUND" } });
    expect(directError(notFound, "fallback")).toBe("Someone you chose isn't in this workspace.");
    expect(directError(Object.assign(new Error("[{\"code\":\"too_big\"}]"), { data: { code: "BAD_REQUEST" } }), "fallback")).toBe("fallback");
    expect(directError({ data: { code: "SERVICE_UNAVAILABLE" } }, "fallback")).toBe("Direct messages aren't available in this workspace yet.");
    expect(directError(null, "fallback")).toBeNull();
  });
});

describe("DirectMessagesNav", () => {
  it("lists conversations by latest message, bold with a spoken count when unread, and marks the open one (FR-14)", () => {
    mocks.list = {
      data: [
        summary({ id: "c0000000000000000000conv1", label: "Ada Lovelace", unreadCount: 3, lastMessageAt: new Date("2026-12-31T09:00:00Z") }),
        summary({ id: "c0000000000000000000conv2", kind: "GROUP", label: "Ada, Sam and Lin", participants: [ada, sam, lin], memberCount: 4, lastMessageAt: new Date("2026-12-31T11:00:00Z") }),
        summary({ id: "c0000000000000000000gen", kind: "PUBLIC_CHANNEL", name: "general", label: "#general" }),
      ],
      isLoading: false, error: null,
    };
    mocks.pathname = `/workspace/${W}/c/c0000000000000000000conv2`;
    render(<DirectMessagesNav workspaceId={W} />);
    const nav = screen.getByRole("navigation", { name: "Direct messages" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([`/workspace/${W}/c/c0000000000000000000conv2`, `/workspace/${W}/c/c0000000000000000000conv1`]);
    expect(links[0]!.getAttribute("aria-current")).toBe("page");
    expect(links[1]!.textContent).toContain("3 unread messages");
    expect(links[1]!.className).toContain("font-semibold");
  });

  it("closes a conversation from the sidebar (FR-14)", async () => {
    mocks.list = { data: [summary({})], isLoading: false, error: null };
    const user = userEvent.setup();
    render(<DirectMessagesNav workspaceId={W} />);
    await user.click(screen.getByRole("button", { name: "Close conversation with Ada Lovelace" }));
    expect(mocks.mutations.hide!.mutate).toHaveBeenCalledWith({ workspaceId: W, conversationId: "c0000000000000000000conv1" });
  });

  it("shows the empty state, opens New message, and hides when collapsed", async () => {
    mocks.list = { data: [], isLoading: false, error: null };
    mocks.candidates = { data: [{ ...person(ME, "Me Myself", "me"), self: true }], isLoading: false, error: null };
    const user = userEvent.setup();
    const { rerender } = render(<DirectMessagesNav workspaceId={W} />);
    expect(screen.getByText("Message a teammate, a small group, or yourself.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "New message" }));
    expect(screen.getByRole("dialog", { name: "New message" })).toBeTruthy();
    rerender(<DirectMessagesNav workspaceId={W} collapsed />);
    expect(screen.queryByText("Direct messages")).toBeNull();
  });
});

describe("NewMessageDialog", () => {
  it("picks people for a group and opens the conversation for exactly that set (FR-12, FR-15)", async () => {
    mocks.candidates = { data: [{ ...person(ME, "Me Myself", "me"), self: true }, { ...ada, self: false }, { ...sam, self: false }], isLoading: false, error: null };
    const user = userEvent.setup();
    render(<NewMessageDialog workspaceId={W} onClose={vi.fn()} />);
    const dialog = screen.getByRole("dialog", { name: "New message" });
    expect(within(dialog).getByRole("button", { name: "Open conversation" }).hasAttribute("disabled")).toBe(true);
    await user.click(within(dialog).getByRole("checkbox", { name: /Ada Lovelace/ }));
    await user.click(within(dialog).getByRole("checkbox", { name: /Sam Okoro/ }));
    expect(within(dialog).getByRole("checkbox", { name: /Ada Lovelace/ }).getAttribute("aria-checked")).toBe("true");
    expect(within(dialog).getByText("2 of 8 chosen")).toBeTruthy();
    // Message yourself is offered only before anyone is chosen.
    expect(within(dialog).queryByText("Me Myself (you)")).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Open group message" }));
    expect(mocks.mutations.open!.mutate).toHaveBeenCalledWith({ workspaceId: W, userIds: [ADA, SAM] });
  });

  it("removes a chosen person and refuses a ninth (FR-15)", async () => {
    const many = Array.from({ length: 9 }, (_, index) => ({ ...person(`c00000000000000000000000${index}x`, `Person ${index}`, `p${index}`), self: false }));
    mocks.candidates = { data: many, isLoading: false, error: null };
    render(<NewMessageDialog workspaceId={W} onClose={vi.fn()} />);
    for (const candidate of many) fireEvent.click(screen.getByRole("checkbox", { name: new RegExp(`^${candidate.label}`) }));
    expect(screen.getByRole("alert").textContent).toBe("Up to 8 people besides you.");
    expect(screen.getByText("8 of 8 chosen")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove Person 0" }));
    expect(screen.getByText("7 of 8 chosen")).toBeTruthy();
  });

  it("messages yourself with an empty list (FR-13) and navigates to the draft or the conversation", async () => {
    mocks.candidates = { data: [{ ...person(ME, "Me Myself", "me"), self: true }], isLoading: false, error: null };
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<NewMessageDialog workspaceId={W} onClose={onClose} />);
    await user.click(screen.getByRole("button", { name: /Me Myself \(you\)/ }));
    expect(mocks.mutations.open!.mutate).toHaveBeenCalledWith({ workspaceId: W, userIds: [] });
    mocks.mutations.open!.options!.onSuccess!({ conversationId: null, draftKey: "abc", participants: [] }, {});
    expect(onClose).toHaveBeenCalled();
    expect(mocks.push).toHaveBeenCalledWith(`/workspace/${W}/c/new?to=abc`);
    mocks.mutations.open!.options!.onSuccess!({ conversationId: "c0000000000000000000conv1", draftKey: null }, {});
    expect(mocks.push).toHaveBeenLastCalledWith(`/workspace/${W}/c/c0000000000000000000conv1`);
  });

  it("searches people as you type", async () => {
    mocks.candidates = { data: [], isLoading: false, error: null };
    const user = userEvent.setup();
    render(<NewMessageDialog workspaceId={W} onClose={vi.fn()} />);
    await user.type(screen.getByRole("searchbox", { name: "To" }), "ada");
    await vi.waitFor(() => expect(mocks.candidateInputs.at(-1)).toEqual({ workspaceId: W, query: "ada" }));
  });
});

describe("MessageButton", () => {
  it("opens the one-to-one conversation with the member (FR-15)", async () => {
    const user = userEvent.setup();
    render(<MessageButton workspaceId={W} userId={ADA} label="Ada Lovelace" />);
    await user.click(screen.getByRole("button", { name: "Message Ada Lovelace" }));
    expect(mocks.mutations.open!.mutate).toHaveBeenCalledWith({ workspaceId: W, userIds: [ADA] });
  });

  it("says why it could not open", () => {
    mocks.mutations.open!.error = Object.assign(new Error("Someone you chose isn't in this workspace."), { data: { code: "NOT_FOUND" } });
    render(<MessageButton workspaceId={W} userId={ADA} label="Ada Lovelace" />);
    expect(screen.getByRole("alert").textContent).toBe("Someone you chose isn't in this workspace.");
  });
});

describe("DirectHeader", () => {
  it("shows the person with their username, and no Leave for a direct message", async () => {
    const user = userEvent.setup();
    render(withChakra(<DirectHeader workspaceId={W} conversation={detail({})} />));
    expect(screen.getByText("@ada")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Conversation options" }));
    expect(await screen.findByRole("menuitem", { name: "Close conversation" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Leave group" })).toBeNull();
  });

  it("labels a self conversation as notes to self (FR-13)", () => {
    render(withChakra(<DirectHeader workspaceId={W} conversation={detail({ self: true, participants: [], label: "Me Myself (you)", memberCount: 1 })} />));
    expect(screen.getByText("Notes to self")).toBeTruthy();
  });

  it("leaves a group after confirming (FR-12)", async () => {
    const user = userEvent.setup();
    const group = detail({ kind: "GROUP", label: "Ada, Sam and Lin", participants: [ada, sam, lin], memberCount: 4 });
    render(withChakra(<DirectHeader workspaceId={W} conversation={group} />));
    expect(screen.getByText("4 people")).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "People in this conversation" })).getAllByRole("listitem")).toHaveLength(3);
    await user.click(screen.getByRole("button", { name: "Conversation options" }));
    await user.click(await screen.findByRole("menuitem", { name: "Leave group" }));
    const dialog = screen.getByRole("dialog", { name: "Leave this group?" });
    await user.click(within(dialog).getByRole("button", { name: "Leave group" }));
    expect(mocks.mutations.leave!.mutate).toHaveBeenCalledWith({ workspaceId: W, conversationId: group.id });
    mocks.mutations.leave!.options!.onSuccess!({ left: true }, {});
    expect(mocks.push).toHaveBeenCalledWith(`/workspace/${W}`);
  });
});

describe("DirectDraft", () => {
  it("refuses a broken link", () => {
    render(<DirectDraft workspaceId={W} draftKey="not-a-key" viewer={{ label: "Me Myself" }} />);
    expect(screen.getByText("Conversation not found")).toBeTruthy();
    expect(mocks.mutations.open!.mutate).not.toHaveBeenCalled();
  });

  it("opens the existing conversation when it appeared meanwhile", () => {
    render(<DirectDraft workspaceId={W} draftKey={encodeDraftKey([ADA])} viewer={{ label: "Me Myself" }} />);
    expect(mocks.mutations.open!.mutate).toHaveBeenCalledWith({ workspaceId: W, userIds: [ADA] });
    mocks.mutations.open!.options!.onSuccess!({ conversationId: "c0000000000000000000conv1", draftKey: null }, {});
    expect(mocks.replace).toHaveBeenCalledWith(`/workspace/${W}/c/c0000000000000000000conv1`);
  });

  it("sends the first message with Enter and keeps one nonce for a retry (F4, NFR-12)", async () => {
    const { rerender } = render(<DirectDraft workspaceId={W} draftKey={encodeDraftKey([ADA])} viewer={{ label: "Me Myself" }} />);
    mocks.mutations.open!.options!.onSuccess!({ conversationId: null, draftKey: "k", participants: [ada] }, {});
    rerender(<DirectDraft workspaceId={W} draftKey={encodeDraftKey([ADA])} viewer={{ label: "Me Myself" }} />);
    expect(await screen.findByText("This is the start of your conversation with Ada Lovelace.")).toBeTruthy();
    const box = screen.getByRole("textbox", { name: "Message Ada Lovelace" });
    fireEvent.change(box, { target: { value: "Hello Ada" } });
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    expect(mocks.mutations.sendFirst!.mutate).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "Enter" });
    const first = mocks.mutations.sendFirst!.mutate.mock.calls[0]![0] as { userIds: string[]; body: string; clientNonce: string };
    expect(first).toMatchObject({ workspaceId: W, userIds: [ADA], body: "Hello Ada" });

    mocks.mutations.sendFirst!.error = new Error("Network");
    rerender(<DirectDraft workspaceId={W} draftKey={encodeDraftKey([ADA])} viewer={{ label: "Me Myself" }} />);
    expect(screen.getByRole("alert").textContent).toContain("Not sent.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    const second = mocks.mutations.sendFirst!.mutate.mock.calls[1]![0] as { clientNonce: string };
    expect(second.clientNonce).toBe(first.clientNonce);

    mocks.mutations.sendFirst!.options!.onSuccess!({ conversationId: "c0000000000000000000conv9", message: {} }, {});
    expect(mocks.replace).toHaveBeenCalledWith(`/workspace/${W}/c/c0000000000000000000conv9`);
  });

  it("shows the notes-to-self intro for yourself (FR-13)", async () => {
    const { rerender } = render(<DirectDraft workspaceId={W} draftKey={encodeDraftKey([])} viewer={{ label: "Me Myself" }} />);
    expect(mocks.mutations.open!.mutate).toHaveBeenCalledWith({ workspaceId: W, userIds: [] });
    mocks.mutations.open!.options!.onSuccess!({ conversationId: null, draftKey: "k", participants: [] }, {});
    rerender(<DirectDraft workspaceId={W} draftKey={encodeDraftKey([])} viewer={{ label: "Me Myself" }} />);
    expect(await screen.findByRole("heading", { name: "Me Myself (you)" })).toBeTruthy();
    expect(screen.getByText("Notes to self. Drafts, links and /remind me live here.")).toBeTruthy();
  });
});
