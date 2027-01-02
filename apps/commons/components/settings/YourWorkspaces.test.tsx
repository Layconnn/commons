import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { chooseRowAction, openRowMenu, renderUi as render } from "@/components/ui/rowMenu.testing";

const mocks = vi.hoisted(() => ({
  leave: vi.fn(),
  reset: vi.fn(),
  error: null as null | { data: { code: string } },
}));

vi.mock("@/hooks/useWorkspace", () => ({
  useWorkspaceSwitcherList: () => ({ isLoading: false, data: { pages: [{ items: [
    { workspaceId: "w1", name: "Platform", role: "OWNER" },
    { workspaceId: "w2", name: "Marketing", role: "MEMBER" },
    { workspaceId: "w3", name: "Design Guild", role: "ADMIN" },
  ] }] } }),
}));
// "Your permissions" has its own tests (components/permissions).
vi.mock("@/components/permissions/YourPermissions", () => ({ YourPermissions: () => null }));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({ workspace: { listForUser: { invalidate: vi.fn() } }, preferences: { get: { invalidate: vi.fn() }, notificationLevels: { invalidate: vi.fn() } } }),
    preferences: { notificationLevels: { useQuery: () => ({ data: [{ workspaceId: "w2", name: "Marketing", level: "INVOLVED" }, { workspaceId: "w3", name: "Design Guild", level: "NONE" }] }) } },
    workspace: { leave: { useMutation: () => ({ mutate: mocks.leave, reset: mocks.reset, isPending: false, error: mocks.error }) } },
  },
}));

import { YourWorkspaces } from "./YourWorkspaces";

describe("Your workspaces", () => {
  beforeEach(() => { mocks.leave.mockReset(); mocks.error = null; });
  afterEach(cleanup);

  it("lists each workspace with its role and notification level", () => {
    render(<YourWorkspaces titleId="t" />);
    const rows = within(screen.getByRole("table", { name: "Your workspaces" })).getAllByRole("row").slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("PlatformOwnerEverything"),
      expect.stringContaining("MarketingMemberOnly what involves me"),
      expect.stringContaining("Design GuildAdminNothing"),
    ]);
  });

  it("tells an owner to transfer ownership first", async () => {
    render(<YourWorkspaces titleId="t" />);
    expect(screen.getByText(/To leave a workspace you own, transfer its ownership/)).toBeTruthy();
    const menu = await openRowMenu("Platform");
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent?.trim())).toEqual(["Open", "View details", "Your permissions", "Change notifications", "Transfer ownership"]);
    expect(within(menu).getByRole("menuitem", { name: "Transfer ownership" }).getAttribute("href")).toBe("/workspace/w1/members");
  });

  it("asks before leaving, then says it's done", async () => {
    render(<YourWorkspaces titleId="t" />);
    await chooseRowAction("Marketing", "Leave workspace");
    const dialog = await screen.findByRole("dialog", { name: "Leave Marketing?" });
    expect(dialog.textContent).toContain("You’ll lose access to its discussions and decisions");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.leave).not.toHaveBeenCalled();

    await chooseRowAction("Marketing", "Leave workspace");
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Leave workspace" }));
    expect(mocks.leave).toHaveBeenCalledWith({ workspaceId: "w2" }, expect.any(Object));
    act(() => { void mocks.leave.mock.calls[0]![1].onSuccess(); });
    expect(screen.getByRole("status").textContent).toBe("You left Marketing.");
  });

  it("explains a refusal in the dialog", async () => {
    mocks.error = { data: { code: "CONFLICT" } };
    render(<YourWorkspaces titleId="t" />);
    await chooseRowAction("Marketing", "Leave workspace");
    expect(within(await screen.findByRole("dialog")).getByRole("alert").textContent).toBe("Transfer ownership before leaving this workspace.");
  });
});
