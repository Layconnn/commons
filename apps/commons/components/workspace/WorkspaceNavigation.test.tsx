import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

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

import { WorkspaceNavigation } from "./WorkspaceNavigation";

const workspaces = [{ workspaceId: "w1", name: "Platform" }, { workspaceId: "w2", name: "Marketing" }];

describe("WorkspaceNavigation", () => {
  afterEach(() => { cleanup(); mocks.setCreate.mockReset(); mocks.pathname = "/workspace/w1/decisions"; mocks.aiState = "ready"; });

  it("shows Home, Inbox, Saved and Scheduled, the workspace's pages under its name, and the member's workspaces", () => {
    render(<WorkspaceNavigation workspaceId="w1" workspaceName="Platform" workspaces={workspaces} />);
    const primary = screen.getByRole("navigation", { name: "Primary navigation" });
    expect(within(primary).getAllByRole("link").map((link) => link.textContent).slice(0, 4)).toEqual(["Home", "Saved", "Scheduled", "My action items"]);
    expect(within(primary).getByRole("link", { name: "My tasks" }).getAttribute("href")).toBe("/my-tasks");
    // Scheduled messages and reminders (real time FRD, F11, F12).
    expect(within(primary).getByRole("link", { name: "Scheduled" }).getAttribute("href")).toBe("/scheduled");
    // My action items (knowledge FRD, F14 step 5; FR-69).
    expect(within(primary).getByRole("link", { name: "My action items" }).getAttribute("href")).toBe("/action-items");
    // Why is this here? (work FRD, F14.1; FR-57).
    expect(within(primary).getByRole("link", { name: "Why is this here?" }).getAttribute("href")).toBe("/why");
    expect(within(primary).getByRole("button", { name: "Inbox (sidebar)" })).toBeTruthy();
    const workspace = screen.getByRole("navigation", { name: "Workspace navigation" });
    // H5 work rows add their sections after these.
    expect(within(workspace).getAllByRole("link").map((link) => link.textContent).slice(0, 5)).toEqual(["Overview", "Discussions", "Decisions", "Members", "Settings"]);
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

  it("collapsed: icons with names for screen readers, no workspace list", () => {
    mocks.pathname = "/workspace";
    render(<WorkspaceNavigation workspaceId="w1" workspaceName="Platform" workspaces={workspaces} collapsed />);
    expect(screen.getByRole("link", { name: "Home" }).getAttribute("aria-current")).toBe("page");
    expect(screen.queryByRole("navigation", { name: "Your workspaces" })).toBeNull();
    expect(screen.getByRole("button", { name: "Create a workspace" })).toBeTruthy();
  });
});
