import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  closeMobileNav: vi.fn(),
  sidebarOpen: true,
  mobileNavOpen: true,
  workspaceDenied: false,
  twoStep: false,
  pathname: "/workspace/workspace-1",
  search: "",
  shared: undefined as undefined | { workspace: { id: string; name: string } },
  sharedLoading: false,
  replace: vi.fn(),
  kind: "",
}));

vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname, useRouter: () => ({ replace: mocks.replace }), useSearchParams: () => new URLSearchParams(mocks.search) }));
vi.mock("@/hooks/useGuests", () => ({
  useSharedWithMe: (_workspaceId: string, enabled: boolean) => ({ data: enabled ? mocks.shared : undefined, isLoading: enabled && mocks.sharedLoading }),
  useGuestLabels: () => ({ data: { guests: [] } }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "user-1", name: "Maya Chen", username: "maya", email: "maya@example.com" } }),
}));
vi.mock("@/hooks/useWorkspace", () => ({
  useWorkspaceSwitcherList: () => ({
    data: { pages: [{ items: [{ workspaceId: "workspace-1", name: "Open Atlas" }] }] },
    isLoading: false,
    isError: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
  }),
  useWorkspaceDetail: () => ({ data: { name: "Open Atlas" }, error: mocks.twoStep ? { data: { code: "FORBIDDEN", twoStep: { workspaceId: "workspace-1", name: "Open Atlas" } } } : mocks.workspaceDenied ? { data: { code: "FORBIDDEN" } } : null }),
}));
vi.mock("@/stores/ui.store", () => ({
  useUiStore: (select: (state: {
    isSidebarOpen: boolean;
    isMobileNavOpen: boolean;
    toggleSidebar: () => void;
    setMobileNavOpen: (open: boolean) => void;
  }) => unknown) => select({
    isSidebarOpen: mocks.sidebarOpen,
    isMobileNavOpen: mocks.mobileNavOpen,
    toggleSidebar: vi.fn(),
    setMobileNavOpen: mocks.closeMobileNav,
  }),
}));
vi.mock("@/lib/trpc/api-client", () => ({ trpc: { conversation: { get: { useQuery: (_input: unknown, options: { enabled: boolean }) => ({ data: options.enabled || !mocks.kind ? undefined : { kind: mocks.kind } }) } } } }));
vi.mock("@/components/common/AppIcon", () => ({ AppIcon: () => <span aria-hidden="true" /> }));
vi.mock("@/components/shell/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("@/components/shell/WorkspaceSwitcher", () => ({ WorkspaceSwitcher: ({ currentId, workspaces }: { currentId?: string; workspaces: Array<{ name: string }> }) => <div data-testid="workspace-switcher" data-current-id={currentId ?? ""}>{workspaces.map((workspace) => workspace.name).join(", ")}</div> }));
vi.mock("@/components/notification/NotificationDropdown", () => ({ NotificationDropdown: () => <div>Notifications</div> }));
vi.mock("@/components/live/LiveProvider", () => ({ LiveProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>, LiveStatusNote: () => null }));
vi.mock("@/components/common/SmoothScroll", () => ({ SmoothScroll: () => null }));
vi.mock("@/components/presence/PresenceProvider", () => ({ PresenceProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/workspace/WorkspaceNavigation", () => ({ WorkspaceNavigation: ({ workspaceId, guest }: { workspaceId?: string; guest?: boolean }) => <nav data-workspace-id={workspaceId ?? ""}>{guest ? "Guest links" : "Workspace links"}</nav> }));

vi.mock("@/components/two-step/TwoStepGate", () => ({ TwoStepGate: ({ workspaceName, onSettingUp }: { workspaceName: string; onSettingUp: (on: boolean) => void }) => <div>{workspaceName} requires two-step<button type="button" onClick={() => onSettingUp(true)}>Set up</button><button type="button" onClick={() => onSettingUp(false)}>Open</button></div> }));
vi.mock("@/components/settings/PreferencesSync", () => ({ PreferencesSync: () => null }));
vi.mock("@/components/pwa/ServiceWorkerRegistrar", () => ({ ServiceWorkerRegistrar: () => null }));

import { useViewerIsGuest } from "@/components/guests/GuestContext";
import { WorkspaceAppShell } from "@/components/shell/WorkspaceAppShell";

describe("WorkspaceAppShell mobile navigation", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    mocks.closeMobileNav.mockReset();
    mocks.workspaceDenied = false;
    mocks.twoStep = false;
    mocks.pathname = "/workspace/workspace-1";
    mocks.search = "";
    mocks.shared = undefined;
    mocks.sharedLoading = false;
    mocks.replace.mockReset();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("names Commons once in the drawer, keeps no keyboard hint there and retains keyboard close", () => {
    render(<WorkspaceAppShell><p>Workspace content</p></WorkspaceAppShell>);

    const drawer = screen.getByRole("dialog", { name: "Workspace navigation" });
    expect(within(drawer).getAllByText("Commons")).toHaveLength(1);
    expect(within(drawer).getByTestId("workspace-switcher")).toBeTruthy();
    expect(within(drawer).getByRole("button", { name: "Search or ask why" })).toBeTruthy();
    const close = within(drawer).getByRole("button", { name: "Close navigation" });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(mocks.closeMobileNav).toHaveBeenCalledWith(false);
  });

  it("lets an expanded menu inside the drawer handle Escape first", () => {
    render(<WorkspaceAppShell><p>Workspace content</p></WorkspaceAppShell>);
    const drawer = screen.getByRole("dialog", { name: "Workspace navigation" });
    const menu = document.createElement("details");
    menu.open = true;
    drawer.append(menu);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(mocks.closeMobileNav).not.toHaveBeenCalled();
  });

  // Swapping the page out and back would lose what was typed or sent in it.
  it("keeps a page a guest may open mounted while it asks whether they are one", () => {
    const mounted = vi.fn();
    function Page() { useEffect(() => { mounted(); }, []); return <p>Channel</p>; }
    mocks.pathname = "/workspace/workspace-1/c/channel-1";
    const view = render(<WorkspaceAppShell><Page /></WorkspaceAppShell>);
    mocks.workspaceDenied = true;
    mocks.sharedLoading = true;
    view.rerender(<WorkspaceAppShell><Page /></WorkspaceAppShell>);
    expect(screen.getByText("Channel")).toBeTruthy();
    mocks.sharedLoading = false;
    mocks.shared = { workspace: { id: "workspace-1", name: "Open Atlas" } };
    view.rerender(<WorkspaceAppShell><Page /></WorkspaceAppShell>);
    expect(screen.getByText("Channel")).toBeTruthy();
    expect(mounted).toHaveBeenCalledTimes(1);

    // A page that is not for guests still waits for the answer.
    mocks.pathname = "/workspace/workspace-1/members";
    mocks.sharedLoading = true;
    mocks.shared = undefined;
    view.rerender(<WorkspaceAppShell><Page /></WorkspaceAppShell>);
    expect(screen.queryByText("Channel")).toBeNull();
  });

  // Arch redesign FR-24.
  it("leads from a decision back to the list with the filters it had", () => {
    mocks.pathname = "/workspace/workspace-1/decisions/decision-1";
    mocks.search = "status=PROPOSED&focus=title";
    render(<WorkspaceAppShell><p>Record</p></WorkspaceAppShell>);
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb", hidden: true });
    expect(crumbs.textContent).toBe("Open Atlas / Decisions");
    expect(within(crumbs).getByRole("link", { name: "Decisions", hidden: true }).getAttribute("href")).toBe("/workspace/workspace-1/decisions?status=PROPOSED");
  });

  it("names the section a page is in", () => {
    for (const [path, trail] of [["tasks", "Open Atlas / Tasks"], ["projects/p1", "Open Atlas / Projects"], ["pages/p1", "Open Atlas / Pages"], ["", "Open Atlas"]] as const) {
      mocks.pathname = `/workspace/workspace-1${path ? `/${path}` : ""}`;
      const { unmount } = render(<WorkspaceAppShell><p>Page</p></WorkspaceAppShell>);
      expect(screen.getByRole("navigation", { name: "Breadcrumb", hidden: true }).textContent).toBe(trail);
      unmount();
    }
  });

  it("leads from a channel back to Channels, and names a direct message's section", () => {
    for (const [path, kind, trail] of [["c/c1", "PUBLIC_CHANNEL", "Open Atlas / Channels"], ["c/c1", "PRIVATE_CHANNEL", "Open Atlas / Channels"], ["c/c1", "GROUP", "Open Atlas / Direct messages"], ["c/new", "", "Open Atlas / Direct messages"], ["c/c1", "", "Open Atlas"]] as const) {
      mocks.pathname = `/workspace/workspace-1/${path}`;
      mocks.kind = kind;
      const { unmount } = render(<WorkspaceAppShell><p>Page</p></WorkspaceAppShell>);
      const crumbs = screen.getByRole("navigation", { name: "Breadcrumb", hidden: true });
      expect(crumbs.textContent).toBe(trail);
      expect(within(crumbs).queryByRole("link", { name: "Channels", hidden: true })?.getAttribute("href") ?? null).toBe(trail.endsWith("Channels") ? "/workspace/workspace-1/channels" : null);
      unmount();
    }
    mocks.kind = "";
  });

  // H7 F4.2, F4.3: a guest is refused the workspace but has what is shared with them.
  it("keeps a guest on what is shared with them, and tells the page they are a guest", () => {
    function Viewer() { return <p>{useViewerIsGuest() ? "Guest view" : "Member view"}</p>; }
    mocks.workspaceDenied = true;
    mocks.shared = { workspace: { id: "workspace-1", name: "Open Atlas" } };
    mocks.pathname = "/workspace/workspace-1/c/channel-1";
    const { unmount } = render(<WorkspaceAppShell><Viewer /></WorkspaceAppShell>);
    expect(screen.getByText("Guest view")).toBeTruthy();
    expect(screen.getAllByText("Guest links").length).toBeGreaterThan(0);
    expect(screen.queryByText("Workspace unavailable")).toBeNull();
    expect(screen.getByRole("link", { name: "Shared with you", hidden: true }).getAttribute("href")).toBe("/workspace/workspace-1/shared");
    expect(mocks.replace).not.toHaveBeenCalled();
    unmount();

    mocks.pathname = "/workspace/workspace-1/members";
    render(<WorkspaceAppShell><Viewer /></WorkspaceAppShell>);
    expect(mocks.replace).toHaveBeenCalledWith("/workspace/workspace-1/shared");
    expect(screen.queryByText("Guest view")).toBeNull();
  });

  it("removes revoked workspace identity and links from cached shell navigation", () => {
    mocks.workspaceDenied = true;
    render(<WorkspaceAppShell><p>Workspace access restricted</p></WorkspaceAppShell>);

    expect(screen.getByText("Workspace unavailable")).toBeTruthy();
    expect(screen.queryByText("Open Atlas")).toBeNull();
    for (const switcher of screen.getAllByTestId("workspace-switcher")) {
      expect(switcher.getAttribute("data-current-id")).toBe("");
      expect(switcher.textContent).not.toContain("Open Atlas");
    }
    for (const nav of screen.getAllByText("Workspace links")) {
      expect(nav.getAttribute("data-workspace-id")).toBe("");
    }
  });

  // H7 FR-82.
  it("shows the set-up in place of a workspace that requires two-step, until its codes are saved", () => {
    mocks.twoStep = true;
    const page = <WorkspaceAppShell><p>Workspace content</p></WorkspaceAppShell>;
    const { rerender } = render(page);
    expect(screen.getByText("Open Atlas requires two-step")).toBeTruthy();
    expect(screen.queryByText("Workspace content")).toBeNull();
    expect(screen.queryByText(/no longer have access/)).toBeNull();
    expect(screen.getByRole("navigation", { name: "Breadcrumb", hidden: true }).textContent).toBe("Home / Open Atlas");
    // Nothing else in the shell asks about the workspace.
    for (const links of screen.getAllByText("Workspace links")) expect(links.getAttribute("data-workspace-id")).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Set up", hidden: true }));
    mocks.twoStep = false;
    rerender(<WorkspaceAppShell><p>Workspace content</p></WorkspaceAppShell>);
    expect(screen.queryByText("Workspace content")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open", hidden: true }));
    expect(screen.getByText("Workspace content")).toBeTruthy();
  });
});
