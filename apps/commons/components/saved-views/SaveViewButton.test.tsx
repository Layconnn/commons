import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const W = "c000000000000000000000001";
const mocks = vi.hoisted(() => ({
  search: "",
  replace: vi.fn(),
  create: { mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null as null | { data?: { code?: string }; message?: string } },
  list: { data: undefined as unknown },
}));
vi.mock("next/navigation", () => ({
  usePathname: () => `/workspace/${W}/decisions`,
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock("@/hooks/useSavedViews", () => ({
  useSavedViews: (workspaceId?: string) => (workspaceId ? mocks.list : { data: undefined }),
  useSavedViewActions: () => ({ create: mocks.create }),
}));

import { SavedViewNotice } from "./SavedViewNotice";
import { SaveViewButton } from "./SaveViewButton";

describe("SaveViewButton", () => {
  afterEach(() => { cleanup(); mocks.search = ""; mocks.create.error = null; mocks.create.mutate.mockReset(); });

  it("saves the page with the codec's filters under a 1 to 60 character name (FR-37)", async () => {
    mocks.search = "status=DECIDED&junk=1&type=ADR";
    const user = userEvent.setup();
    render(<SaveViewButton workspaceId={W} page="DECISIONS" />);
    await user.click(screen.getByRole("button", { name: "Save view" }));
    const dialog = screen.getByRole("dialog", { name: "Save view" });
    expect(dialog.textContent).toContain("Decisions with Type: ADR, Status: Decided");
    expect(dialog.textContent).toContain("Only you can see it.");

    await user.click(within(dialog).getByRole("button", { name: "Save view" }));
    expect(within(dialog).getByRole("alert").textContent).toBe("Name the view.");
    expect(mocks.create.mutate).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText("Name"), " Decided ADRs ");
    await user.click(within(dialog).getByRole("button", { name: "Save view" }));
    expect(mocks.create.mutate).toHaveBeenCalledWith(
      { workspaceId: W, page: "DECISIONS", query: "type=ADR&status=DECIDED", name: "Decided ADRs" },
      expect.anything(),
    );
    const [, options] = mocks.create.mutate.mock.calls[0]!;
    (options as { onSuccess: () => void }).onSuccess();
    expect(await screen.findByText("Saved “Decided ADRs” to Views.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the discussions list as the page alone and shows the 50-view limit in the server's words", async () => {
    mocks.search = "type=ADR";
    mocks.create.error = { data: { code: "CONFLICT" }, message: "You can keep up to 50 views in a workspace. Delete one to save another." };
    const user = userEvent.setup();
    render(<SaveViewButton workspaceId={W} page="DISCUSSIONS" />);
    await user.click(screen.getByRole("button", { name: "Save view" }));
    const dialog = screen.getByRole("dialog", { name: "Save view" });
    expect(dialog.textContent).toContain("as it opens, with no filters");
    expect(within(dialog).getByRole("alert").textContent).toContain("up to 50 views");
  });
});

describe("SavedViewNotice", () => {
  afterEach(() => { cleanup(); mocks.search = ""; mocks.replace.mockReset(); });

  it("says which filters a saved view opened without, and can be dismissed (FR-38)", async () => {
    mocks.search = "status=DECIDED&view=v2";
    mocks.list = { data: { views: [{ id: "v2", name: "Sam's decisions", page: "DECISIONS", query: "status=DECIDED", href: "", dropped: ["owner"] }], limit: 50 } };
    const user = userEvent.setup();
    render(<SavedViewNotice workspaceId={W} />);
    const notice = screen.getByRole("status");
    expect(notice.textContent).toContain("“Sam's decisions” opened without the Owner filter");
    await user.click(screen.getByRole("button", { name: "Dismiss notice" }));
    expect(mocks.replace).toHaveBeenCalledWith(`/workspace/${W}/decisions?status=DECIDED`, { scroll: false });
  });

  it("shows nothing without a view in the address or when nothing was dropped", () => {
    mocks.list = { data: { views: [{ id: "v1", name: "Fine", page: "DECISIONS", query: "", href: "", dropped: [] }], limit: 50 } };
    const { container, rerender } = render(<SavedViewNotice workspaceId={W} />);
    expect(container.textContent).toBe("");
    mocks.search = "view=v1";
    rerender(<SavedViewNotice workspaceId={W} />);
    expect(container.textContent).toBe("");
  });
});
