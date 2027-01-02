import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ pathname: "/workspace/w1/decisions", setCreate: vi.fn(), aiState: "ready" }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));
vi.mock("@/stores/ui.store", () => ({ useUiStore: (select: (state: { setCreateWorkspaceOpen: (open: boolean) => void }) => unknown) => select({ setCreateWorkspaceOpen: mocks.setCreate }) }));
vi.mock("@/components/saved-views/SavedViewsNav", () => ({ SavedViewsNav: ({ workspaceId, collapsed }: { workspaceId?: string; collapsed?: boolean }) => (collapsed ? null : <p>Views for {workspaceId}</p>) }));
vi.mock("@/components/channel/ChannelsNav", () => ({ ChannelsNav: ({ workspaceId, collapsed }: { workspaceId?: string; collapsed?: boolean }) => (collapsed || !workspaceId ? null : <p>Channels for {workspaceId}</p>) }));
vi.mock("@/components/direct/DirectMessagesNav", () => ({ DirectMessagesNav: ({ workspaceId, collapsed }: { workspaceId?: string; collapsed?: boolean }) => (collapsed || !workspaceId ? null : <p>Direct messages for {workspaceId}</p>) }));
vi.mock("@/components/pages/PagesNav", () => ({ PagesNav: ({ workspaceId, collapsed }: { workspaceId?: string; collapsed?: boolean }) => (collapsed || !workspaceId ? null : <p>Pages for {workspaceId}</p>) }));
// Intelligence (H6 FR-4): the AI state decides whether Ask shows.
vi.mock("@/components/intelligence/useAiState", () => ({ useAiState: () => ({ data: { state: mocks.aiState } }) }));
vi.mock("@/components/notification/NotificationDropdown", () => ({ NotificationDropdown: ({ variant }: { variant?: string }) => <button type="button">Inbox ({variant})</button> }));

import { RailMore } from "@/components/shell/RailMore";

import { WorkspaceNavigation } from "./WorkspaceNavigation";

const workspaces = [{ workspaceId: "w1", name: "Platform" }, { workspaceId: "w2", name: "Marketing" }];

describe("WorkspaceNavigation", () => {
  afterEach(() => { cleanup(); mocks.setCreate.mockReset(); mocks.pathname = "/workspace/w1/decisions"; mocks.aiState = "ready"; window.localStorage.clear(); });

  it("shows what is yours, the workspace's pages under its name, and the member's workspaces", () => {
    render(<WorkspaceNavigation workspaceId="w1" workspaceName="Platform" workspaces={workspaces} />);
    for (const more of screen.getAllByRole("button", { name: /^More / })) fireEvent.click(more);
    const primary = screen.getByRole("navigation", { name: "Primary navigation" });
    expect(within(primary).getAllByRole("link").map((link) => link.textContent)).toEqual(["Home", "My tasks", "My action items", "Saved", "Scheduled", "Why is this here?"]);
    expect(within(primary).getByRole("link", { name: "My tasks" }).getAttribute("href")).toBe("/my-tasks");
    // Scheduled messages and reminders (real time FRD, F11, F12).
    expect(within(primary).getByRole("link", { name: "Scheduled" }).getAttribute("href")).toBe("/scheduled");
    // My action items (knowledge FRD, F14 step 5; FR-69).
    expect(within(primary).getByRole("link", { name: "My action items" }).getAttribute("href")).toBe("/action-items");
    // Why is this here? (work FRD, F14.1; FR-57).
    expect(within(primary).getByRole("link", { name: "Why is this here?" }).getAttribute("href")).toBe("/why");
    expect(within(primary).getByRole("button", { name: "Inbox (sidebar)" })).toBeTruthy();
    const workspace = screen.getByRole("navigation", { name: "Workspace navigation" });
    // Every entry of the earlier menu is still here (arch redesign FR-23).
    expect(within(workspace).getAllByRole("link").map((link) => link.textContent)).toEqual(["Platform overview", "Discussions", "Decisions", "Projects", "Tasks", "Cycles", "Automations", "Ask", "Catch me up"]);
    expect(within(workspace).getByRole("link", { name: "Platform overview" }).getAttribute("href")).toBe("/workspace/w1");
    const manage = screen.getByRole("navigation", { name: "Manage workspace" });
    expect(within(manage).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["/workspace/w1/members", "/workspace/w1/teams", "/workspace/w1/settings"]);
    expect(within(workspace).getByRole("link", { name: "Projects" }).getAttribute("href")).toMatch(/\/projects$/);
    expect(within(workspace).getByRole("link", { name: "Cycles" }).getAttribute("href")).toMatch(/\/cycles$/);
    expect(within(workspace).getByRole("link", { name: "Tasks" }).getAttribute("href")).toMatch(/\/tasks$/);
    expect(within(workspace).getByRole("link", { name: "Decisions" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getAllByText("Platform").length).toBeGreaterThanOrEqual(2);
    const mine = screen.getByRole("navigation", { name: "Your workspaces" });
    expect(within(mine).getByRole("link", { name: /Marketing/ }).getAttribute("href")).toBe("/workspace/w2");
    // The member's saved views sit between the workspace's pages and the workspace list (H2 row 8).
    expect(screen.getByText("Views for w1")).toBeTruthy();
    // The workspace's page tree (knowledge FRD, F2).
    expect(screen.getByText("Pages for w1")).toBeTruthy();
    expect(screen.getByText("Direct messages for w1")).toBeTruthy();
    fireEvent.click(within(mine).getByRole("button", { name: "Create workspace" }));
    expect(mocks.setCreate).toHaveBeenCalledWith(true);
    // Closed again: the choice is remembered from one test to the next.
    for (const more of screen.getAllByRole("button", { name: /^More / })) fireEvent.click(more);
  });

  it("shows Ask in the workspace's sections unless the member hides AI features (H6 FR-4, FR-25)", () => {
    mocks.pathname = "/workspace/w1/ask";
    render(<WorkspaceNavigation workspaceId="w1" workspaceName="Platform" workspaces={workspaces} />);
    const ask = within(screen.getByRole("navigation", { name: "Workspace navigation" })).getByRole("link", { name: "Ask" });
    expect(ask.getAttribute("href")).toBe("/workspace/w1/ask");
    expect(ask.getAttribute("aria-current")).toBe("page");
    cleanup();
    mocks.aiState = "hidden";
    render(<WorkspaceNavigation workspaceId="w1" workspaceName="Platform" workspaces={workspaces} />);
    expect(within(screen.getByRole("navigation", { name: "Workspace navigation" })).queryByRole("link", { name: "Ask" })).toBeNull();
  });

  // Arch redesign FRD, "Every entry in today's rail".
  it("keeps More closed until it is opened, remembers that, and opens it for a page inside", () => {
    const more = () => screen.getByRole("button", { name: "More in Platform" });
    const expanded = () => more().getAttribute("aria-expanded");
    const menu = () => render(<WorkspaceNavigation workspaceId="w1" workspaceName="Platform" workspaces={workspaces} />);
    menu();
    expect(expanded()).toBe("false");
    expect(screen.queryByRole("link", { name: "Cycles" })).toBeNull();
    cleanup();

    // It opens by itself for a page inside it, can be closed there, and is not remembered as open.
    mocks.pathname = "/workspace/w1/cycles";
    menu();
    expect(screen.getByRole("link", { name: "Cycles" }).getAttribute("aria-current")).toBe("page");
    cleanup();
    mocks.pathname = "/workspace/w1/decisions";
    menu();
    expect(expanded()).toBe("false");
    fireEvent.click(more());
    expect(expanded()).toBe("true");
    // The other group has its own choice.
    expect(screen.getByRole("button", { name: "More of your pages" }).getAttribute("aria-expanded")).toBe("false");
    cleanup();
    menu();
    expect(expanded()).toBe("true");
    cleanup();

    mocks.pathname = "/workspace/w1/cycles";
    menu();
    fireEvent.click(more());
    expect(expanded()).toBe("false");
    cleanup();
    mocks.pathname = "/workspace/w1/decisions";
    menu();
    expect(expanded()).toBe("false");
  });

  it("keeps what More holds mounted when it closes", () => {
    render(<RailMore group="test" of="here" active={false}><input aria-label="Kept" /></RailMore>);
    const field = screen.getByLabelText<HTMLInputElement>("Kept");
    act(() => { field.value = "typed"; });
    fireEvent.click(screen.getByRole("button", { name: "More here" }));
    fireEvent.click(screen.getByRole("button", { name: "More here" }));
    expect(screen.getByLabelText("Kept")).toBe(field);
  });

  it("collapsed: icons with names for screen readers, no workspace list", () => {
    mocks.pathname = "/workspace";
    render(<WorkspaceNavigation workspaceId="w1" workspaceName="Platform" workspaces={workspaces} collapsed />);
    expect(screen.getByRole("link", { name: "Home" }).getAttribute("aria-current")).toBe("page");
    expect(screen.queryByRole("navigation", { name: "Your workspaces" })).toBeNull();
    expect(screen.getByRole("button", { name: "Create a workspace" })).toBeTruthy();
  });
});
