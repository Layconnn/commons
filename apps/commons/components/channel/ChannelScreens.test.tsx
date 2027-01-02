import { ChakraProvider } from "@chakra-ui/react";
import { cleanup, fireEvent, render as draw, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ConversationDetail } from "@repo/validators/conversation";

// Browse, the join and archived bar, the header with Channel details, and the
// workspace setting (real time FRD, F2, F3, FR-3 to FR-9).
const W = "c000000000000000000000001";
const C = "c000000000000000000000010";
const mutation = () => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, isSuccess: false, error: null as null | { message: string; data?: { code?: string } } });
const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  search: "",
  browse: { data: undefined as unknown, isLoading: false, error: null as unknown, isFetching: false, refetch: vi.fn() },
  browseInputs: [] as unknown[],
  policy: { data: { policy: "MEMBERS", canCreate: true, canChange: true } as unknown },
  members: { data: [] as unknown[], isLoading: false, error: null },
  actions: {} as Record<string, ReturnType<typeof mutation>>,
  role: "MEMBER",
  detail: undefined as unknown,
  openDirect: vi.fn(),
  setLevel: null as null | ReturnType<typeof mutation>,
}));
vi.mock("@/components/teams/AddTeamToChannel", () => ({ AddTeamToChannel: () => null }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace, push: mocks.push }),
  usePathname: () => `/workspace/${W}/c/${C}`,
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock("@/hooks/useChannels", () => ({
  useChannelActions: () => mocks.actions,
  useChannelCreationPolicy: () => mocks.policy,
  useChannelMembers: () => mocks.members,
}));
vi.mock("@/hooks/useWorkspace", () => ({ useWorkspaceDetail: () => ({ data: { name: "Platform", viewerRole: mocks.role } }) }));
vi.mock("@/components/direct/useDirect", () => ({ directError: () => null, useOpenDirect: () => ({ open: mocks.openDirect, isPending: false, error: null }) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "c000000000000000000000099" } }) }));
vi.mock("@/hooks/useDebounced", () => ({ useDebounced: (value: unknown) => value }));
vi.mock("@/components/teams/teamMentionItems", () => ({ useTeamMentionItems: () => [], teamMentionHint: () => "" }));
vi.mock("@/hooks/useMentionMembers", () => ({ useMentionMembers: () => ({ data: [], isLoading: false }) }));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    channel: { browse: { useQuery: (input: unknown) => { mocks.browseInputs.push(input); return mocks.browse; } } },
    conversation: { get: { useQuery: () => ({ data: mocks.detail, error: null }) }, setNotifyLevel: { useMutation: () => mocks.setLevel } },
    useUtils: () => ({ conversation: { get: { invalidate: vi.fn() }, list: { invalidate: vi.fn() } } }),
  },
}));
// AI availability has its own tests (components/intelligence).
vi.mock("@/components/intelligence/useAiState", () => ({ useAiState: () => ({ data: undefined }) }));
vi.mock("./CreateChannelDialog", () => ({ CreateChannelDialog: () => <div role="dialog" aria-label="Create a channel" /> }));

import { chooseRowAction, openRowMenu } from "@/components/ui/rowMenu.testing";
import { uiSystem } from "@/lib/ui-system";
import { BrowseChannels } from "./BrowseChannels";
import { ChannelCreationSetting } from "./ChannelCreationSetting";
import { ChannelHeader } from "./ChannelHeader";
import { ChannelJoinBar } from "./ChannelJoinBar";

const render = (ui: React.ReactElement) => draw(ui, { wrapper: ({ children }) => <ChakraProvider value={uiSystem}>{children}</ChakraProvider> });

function detail(overrides: Partial<ConversationDetail> = {}, can: Partial<ConversationDetail["can"]> = {}): ConversationDetail {
  return {
    id: C, workspaceId: W, kind: "PUBLIC_CHANNEL", name: "design", label: "#design", isGeneral: false, archived: false,
    memberCount: 3, lastMessageAt: null, unreadCount: 0, mentionCount: 0, notifyLevel: "MENTIONS", participants: [], self: false,
    topic: "Crits on Fridays", description: "Design reviews", createdByLabel: "Ada Lovelace", createdAt: new Date("2026-12-01T10:00:00Z"),
    archivedAt: null, participant: true, lastReadAt: null,
    can: { post: true, join: false, leave: true, addPeople: true, removePeople: false, rename: false, editTopic: true, archive: false, ...can },
    ...overrides,
  };
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  mocks.role = "MEMBER";
  mocks.openDirect.mockReset();
  mocks.actions = { join: mutation(), leave: mutation(), update: mutation(), archive: mutation(), unarchive: mutation(), removeMember: mutation(), addMembers: mutation(), setCreationPolicy: mutation() };
  mocks.setLevel = mutation();
  mocks.search = "";
  mocks.browseInputs = [];
  mocks.replace.mockReset();
  mocks.members = { data: [], isLoading: false, error: null };
});
afterEach(() => cleanup());

describe("BrowseChannels", () => {
  const general = { id: "c000000000000000000000011", name: "general", description: null, memberCount: 12, joined: true, archivedAt: null };
  const design = { id: "c000000000000000000000012", name: "design", description: "Design reviews", memberCount: 1, joined: false, archivedAt: null };

  it("lists public channels with members and joined state, and joins one", () => {
    mocks.browse = { ...mocks.browse, data: [general, design] };
    render(<BrowseChannels workspaceId={W} />);
    expect(screen.getByRole("heading", { level: 1, name: "Channels" })).toBeTruthy();
    const rows = within(screen.getByRole("table", { name: "Channels" })).getAllByRole("row").slice(1);
    expect(rows[0]!.textContent).toContain("Joined");
    expect(rows[0]!.textContent).toContain("12 members");
    expect(rows[1]!.textContent).toContain("1 member");
    expect(rows[1]!.textContent).toContain("Design reviews");
    expect(within(rows[1]!).getByRole("link", { name: "design" }).getAttribute("href")).toBe(`/workspace/${W}/c/c000000000000000000000012`);
    expect(screen.queryByRole("button", { name: "Join: #general" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Join: #design" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Join #design?" })).getByRole("button", { name: "Join channel" }));
    expect(mocks.actions.join!.mutate).toHaveBeenCalledWith({ workspaceId: W, conversationId: "c000000000000000000000012" }, expect.anything());
  });

  it("offers what a member may do, keeps #general whole, and lets a manager archive", async () => {
    mocks.browse = { ...mocks.browse, data: [general, { ...design, joined: true }] };
    const names = async (name: string) => { await openRowMenu(name); return screen.getAllByRole("menuitem").map((item) => item.textContent?.trim()); };
    render(<BrowseChannels workspaceId={W} />);
    expect(await names("#general")).toEqual(["Open", "View details", "Copy link", "Add people", "Edit channel", "Notifications"]);
    cleanup();
    render(<BrowseChannels workspaceId={W} />);
    expect((await names("#design")).slice(-1)).toEqual(["Leave channel"]);
    cleanup();
    mocks.role = "ADMIN";
    render(<BrowseChannels workspaceId={W} />);
    await chooseRowAction("#design", "Archive channel");
    fireEvent.click(within(screen.getByRole("dialog", { name: "Archive #design?" })).getByRole("button", { name: "Archive channel" }));
    expect(mocks.actions.archive!.mutate).toHaveBeenCalledWith({ workspaceId: W, conversationId: design.id }, expect.anything());
  });

  it("edits only what changed, with the name for those who may rename", async () => {
    mocks.browse = { ...mocks.browse, data: [{ ...design, joined: true }] };
    mocks.detail = detail({}, { rename: true });
    render(<BrowseChannels workspaceId={W} />);
    await chooseRowAction("#design", "Edit channel");
    const dialog = screen.getByRole("dialog", { name: "Edit #design" });
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Design Team" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save channel" }));
    expect(mocks.actions.update!.mutate).toHaveBeenCalledWith({ workspaceId: W, conversationId: C, name: "design-team" }, expect.anything());
  });

  it("searches by name, switches to archived channels and shows the empty states", () => {
    mocks.browse = { ...mocks.browse, data: [] };
    render(<BrowseChannels workspaceId={W} />);
    expect(screen.getByText("No public channels yet. Create one for a topic your team talks about often.")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search channels by name" }), { target: { value: "des" } });
    expect(mocks.browseInputs.at(-1)).toEqual({ workspaceId: W, query: "des", archived: false });
    expect(screen.getByText("No channels match “des”")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Archived" }));
    expect(mocks.browseInputs.at(-1)).toEqual({ workspaceId: W, query: "des", archived: true });
  });

  it("offers Create only when allowed", () => {
    mocks.browse = { ...mocks.browse, data: [] };
    mocks.policy = { data: { policy: "MANAGERS", canCreate: false, canChange: false } };
    const { unmount } = render(<BrowseChannels workspaceId={W} />);
    expect(screen.queryByRole("button", { name: "Create a channel" })).toBeNull();
    unmount();
    mocks.policy = { data: { policy: "MEMBERS", canCreate: true, canChange: false } };
    render(<BrowseChannels workspaceId={W} />);
    fireEvent.click(screen.getByRole("button", { name: "Create a channel" }));
    expect(screen.getByRole("dialog", { name: "Create a channel" })).toBeTruthy();
  });
});

describe("ChannelJoinBar", () => {
  it("offers Join to a member reading a public channel they have not joined", () => {
    render(<ChannelJoinBar workspaceId={W} conversation={detail({ participant: false }, { join: true, post: false })} />);
    fireEvent.click(screen.getByRole("button", { name: "Join channel" }));
    expect(mocks.actions.join!.mutate).toHaveBeenCalledWith({ workspaceId: W, conversationId: C });
  });

  it("says a channel is archived, with Unarchive for stewards only", () => {
    const { rerender } = render(<ChannelJoinBar workspaceId={W} conversation={detail({ archivedAt: new Date(), archived: true }, { post: false })} />);
    expect(screen.getByRole("region", { name: "Archived channel" }).textContent).toBe("This channel is archived.");
    expect(screen.queryByRole("button", { name: "Unarchive" })).toBeNull();
    rerender(<ChannelJoinBar workspaceId={W} conversation={detail({ archivedAt: new Date(), archived: true }, { post: false, archive: true })} />);
    expect(screen.getByText("This channel is archived. Unarchive it to post.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Unarchive" }));
    expect(mocks.actions.unarchive!.mutate).toHaveBeenCalledWith({ workspaceId: W, conversationId: C });
  });

  it("shows nothing to a participant of an open channel, or in a direct message", () => {
    const { container, rerender } = render(<ChannelJoinBar workspaceId={W} conversation={detail()} />);
    expect(container.textContent).toBe("");
    rerender(<ChannelJoinBar workspaceId={W} conversation={detail({ kind: "DIRECT", name: null })} />);
    expect(container.textContent).toBe("");
  });
});

describe("ChannelHeader and Channel details", () => {
  it("shows the topic and count, and opens details on About with tabs", () => {
    render(<ChannelHeader workspaceId={W} conversation={detail()} />);
    expect(screen.getByText("Crits on Fridays")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Channel details" }));
    const dialog = screen.getByRole("dialog", { name: "#design" });
    const tabs = within(dialog).getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["About", "People", "Settings"]);
    expect(tabs[0]!.getAttribute("aria-selected")).toBe("true");
    expect(within(dialog).getByText(/^By Ada Lovelace on .*2026$/)).toBeTruthy();
    // Participants edit the topic; only stewards rename.
    expect(within(dialog).queryByRole("button", { name: "Edit name" })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Edit topic" }));
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Topic" }), { target: { value: "  Crits on Thursdays " } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(mocks.actions.update!.mutate).toHaveBeenCalledWith({ workspaceId: W, conversationId: C, topic: "Crits on Thursdays" }, expect.anything());
    fireEvent.keyDown(tabs[0]!, { key: "ArrowRight" });
    expect(within(dialog).getByRole("tab", { name: "People" }).getAttribute("aria-selected")).toBe("true");
  });

  it("lets stewards rename with the name rules, and lists people with Message and Remove", async () => {
    mocks.members = { data: [
      { id: "c000000000000000000000099", label: "Ada Lovelace", username: "ada", avatarKey: null, role: "MEMBER", joinedAt: new Date(), steward: true, viaTeam: null },
      { id: "c000000000000000000000098", label: "Sam Okoro", username: "sam", avatarKey: null, role: "ADMIN", joinedAt: new Date(), steward: true, viaTeam: null },
    ], isLoading: false, error: null };
    render(<ChannelHeader workspaceId={W} conversation={detail({}, { rename: true, removePeople: true })} />);
    fireEvent.click(screen.getByRole("button", { name: "Channel details" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit name" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Design Team" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.actions.update!.mutate).toHaveBeenCalledWith({ workspaceId: W, conversationId: C, name: "design-team" }, expect.anything());

    fireEvent.click(screen.getByRole("tab", { name: "People" }));
    const list = screen.getByRole("table", { name: "People in this channel" });
    expect(within(list).getByText("Ada Lovelace (you)")).toBeTruthy();
    expect(within(list).queryByRole("button", { name: "Message: Ada Lovelace" })).toBeNull();
    fireEvent.click(within(list).getByRole("button", { name: "Message: Sam Okoro" }));
    expect(mocks.openDirect).toHaveBeenCalledWith(["c000000000000000000000098"]);
    await chooseRowAction("Sam Okoro", "Remove from channel");
    fireEvent.click(within(screen.getByRole("dialog", { name: "Remove Sam Okoro?" })).getByRole("button", { name: "Remove" }));
    expect(mocks.actions.removeMember!.mutate).toHaveBeenCalledWith({ workspaceId: W, conversationId: C, userId: "c000000000000000000000098" }, expect.anything());
  });

  it("protects #general: no rename, leave or archive", () => {
    render(<ChannelHeader workspaceId={W} conversation={detail({ name: "general", isGeneral: true }, { rename: true, archive: true, leave: false })} />);
    fireEvent.click(screen.getByRole("button", { name: "Channel details" }));
    expect(screen.queryByRole("button", { name: "Edit name" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
    expect(screen.queryByRole("button", { name: "Leave channel" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Archive channel" })).toBeNull();
    expect(screen.getByText("Everyone stays in #general, so it has no Leave or Archive.")).toBeTruthy();
  });

  it("changes the notification level, leaves, and archives after confirming", () => {
    render(<ChannelHeader workspaceId={W} conversation={detail({}, { archive: true })} />);
    fireEvent.click(screen.getByRole("button", { name: "Channel details" }));
    fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
    expect((screen.getByRole("radio", { name: /Mentions/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: /All messages/ }));
    expect(mocks.setLevel!.mutate).toHaveBeenCalledWith({ workspaceId: W, conversationId: C, level: "ALL" }, expect.anything());
    expect((screen.getByRole("radio", { name: /All messages/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Archive channel" }));
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect(mocks.actions.archive!.mutate).toHaveBeenCalledWith({ workspaceId: W, conversationId: C }, expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Leave channel" }));
    expect(mocks.actions.leave!.mutate).toHaveBeenCalledWith({ workspaceId: W, conversationId: C }, expect.anything());
  });

  it("opens Add people after a private channel is created, once", () => {
    mocks.search = "add=1";
    render(<ChannelHeader workspaceId={W} conversation={detail({ kind: "PRIVATE_CHANNEL", name: "leads" })} />);
    expect(screen.getByRole("dialog", { name: "Add people to #leads" })).toBeTruthy();
    expect(mocks.replace).toHaveBeenCalledWith(`/workspace/${W}/c/${C}`, { scroll: false });
  });
});

describe("ChannelCreationSetting", () => {
  it("lets managers choose who creates channels", () => {
    mocks.policy = { data: { policy: "MEMBERS", canCreate: true, canChange: true } };
    render(<ChannelCreationSetting workspaceId={W} canManage />);
    expect((screen.getByRole("radio", { name: /Every member/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: /Only managers/ }));
    expect(mocks.actions.setCreationPolicy!.mutate).toHaveBeenCalledWith({ workspaceId: W, policy: "MANAGERS" }, expect.anything());
    // The choice shows at once, before the server answers.
    expect((screen.getByRole("radio", { name: /Only managers/ }) as HTMLInputElement).checked).toBe(true);
  });

  it("shows members the setting read-only", () => {
    mocks.policy = { data: { policy: "MANAGERS", canCreate: false, canChange: false } };
    render(<ChannelCreationSetting workspaceId={W} canManage={false} />);
    expect((screen.getByRole("radio", { name: /Only managers/ }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText("Only admins and the owner can change this.")).toBeTruthy();
  });
});
