import { ChakraProvider } from "@chakra-ui/react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { uiSystem } from "@/lib/ui-system";

const W = "c000000000000000000000001";
const mocks = vi.hoisted(() => ({
  pathname: "/workspace/c000000000000000000000001",
  push: vi.fn(),
  sidebar: { channels: undefined as unknown, loading: false, failed: false },
  policy: { data: { policy: "MEMBERS", canCreate: true, canChange: false } as unknown },
}));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname, useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/hooks/useChannels", () => ({
  useSidebarChannels: (workspaceId?: string) => (workspaceId ? mocks.sidebar : { channels: undefined, loading: false, failed: false }),
  useChannelCreationPolicy: () => mocks.policy,
}));
vi.mock("./CreateChannelDialog", () => ({ CreateChannelDialog: () => <div role="dialog" aria-label="Create a channel" /> }));

import { ChannelsNav } from "./ChannelsNav";

const channel = (overrides: Record<string, unknown>) => ({
  id: "c000000000000000000000010", name: "general", kind: "PUBLIC_CHANNEL", isGeneral: true, archived: false,
  unreadCount: 0, mentionCount: 0, notifyLevel: "MENTIONS", ...overrides,
});

const view = (props: Partial<Parameters<typeof ChannelsNav>[0]> = {}) =>
  <ChakraProvider value={uiSystem}><ChannelsNav workspaceId={W} {...props} /></ChakraProvider>;

describe("ChannelsNav", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    mocks.policy = { data: { policy: "MEMBERS", canCreate: true, canChange: false } };
    mocks.push.mockReset();
  });
  afterEach(() => { cleanup(); mocks.pathname = `/workspace/${W}`; });

  it("lists your channels by name, marks the open one, and links each to its conversation", () => {
    mocks.sidebar = { channels: [channel({}), channel({ id: "c000000000000000000000011", name: "design", isGeneral: false })], loading: false, failed: false };
    mocks.pathname = `/workspace/${W}/c/c000000000000000000000011`;
    render(view());
    const nav = screen.getByRole("navigation", { name: "Channels" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(["general", "design"]);
    expect(links[1]!.getAttribute("href")).toBe(`/workspace/${W}/c/c000000000000000000000011`);
    expect(links[1]!.getAttribute("aria-current")).toBe("page");
  });

  it("makes unread channels bold, shows mention badges with a spoken count, and dims muted ones", () => {
    mocks.sidebar = {
      channels: [
        channel({ id: "c000000000000000000000012", name: "design", isGeneral: false, unreadCount: 4 }),
        channel({ id: "c000000000000000000000013", name: "leads", kind: "PRIVATE_CHANNEL", isGeneral: false, unreadCount: 3, mentionCount: 3 }),
        channel({ id: "c000000000000000000000014", name: "random", isGeneral: false, unreadCount: 9, notifyLevel: "NOTHING" }),
      ],
      loading: false, failed: false,
    };
    render(view());
    const design = screen.getByRole("link", { name: /^design/ });
    expect(design.className).toContain("font-semibold");
    expect(design.textContent).toContain("4 unread messages");
    const leads = screen.getByRole("link", { name: /^leads/ });
    expect(leads.textContent).toContain("private, 3 mentions");
    const random = screen.getByRole("link", { name: /^random/ });
    expect(random.className).toContain("opacity-70");
    expect(random.className).not.toContain("font-semibold");
    expect(random.textContent).toContain("muted");
  });

  it("offers Create only when the workspace setting allows it, and always Browse", async () => {
    mocks.sidebar = { channels: [channel({})], loading: false, failed: false };
    const user = userEvent.setup();
    const { unmount } = render(view());
    await user.click(screen.getByRole("button", { name: "Add channel" }));
    expect(await screen.findByRole("menuitem", { name: "Create a channel" })).toBeTruthy();
    await user.click(screen.getByRole("menuitem", { name: "Browse channels" }));
    expect(mocks.push).toHaveBeenCalledWith(`/workspace/${W}/channels`);
    unmount();

    mocks.policy = { data: { policy: "MANAGERS", canCreate: false, canChange: false } };
    render(view());
    await user.click(screen.getByRole("button", { name: "Add channel" }));
    expect(await screen.findByRole("menuitem", { name: "Browse channels" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Create a channel" })).toBeNull();
  });

  it("opens the create dialog from the menu", async () => {
    mocks.sidebar = { channels: [], loading: false, failed: false };
    const user = userEvent.setup();
    render(view());
    expect(screen.getByText("Join a channel to see it here.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add channel" }));
    await user.click(await screen.findByRole("menuitem", { name: "Create a channel" }));
    expect(screen.getByRole("dialog", { name: "Create a channel" })).toBeTruthy();
  });

  it("stays out of the way while collapsed, outside a workspace, or when channels are unavailable", () => {
    mocks.sidebar = { channels: [channel({})], loading: false, failed: false };
    const { container, rerender } = render(view({ collapsed: true }));
    expect(container.textContent).toBe("");
    rerender(view({ workspaceId: undefined }));
    expect(container.textContent).toBe("");
    mocks.sidebar = { channels: undefined, loading: false, failed: true };
    rerender(view());
    expect(container.textContent).toBe("");
  });
});
