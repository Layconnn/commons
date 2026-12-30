import { ChakraProvider } from "@chakra-ui/react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { uiSystem } from "@/lib/ui-system";

const W = "c000000000000000000000001";
const mutation = () => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null as null | { data?: { code?: string }; message?: string } });
const mocks = vi.hoisted(() => ({
  pathname: "/workspace/c000000000000000000000001/decisions",
  search: "",
  list: { data: undefined as unknown, isLoading: false, error: null as unknown },
  actions: {} as Record<string, ReturnType<typeof mutation>>,
}));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname, useSearchParams: () => new URLSearchParams(mocks.search) }));
vi.mock("@/hooks/useSavedViews", () => ({
  useSavedViews: (workspaceId?: string) => (workspaceId ? mocks.list : { data: undefined, isLoading: false, error: null }),
  useSavedViewActions: () => mocks.actions,
}));

import { SavedViewsNav } from "./SavedViewsNav";

const decided = { id: "v1", name: "Decided ADRs", page: "DECISIONS", query: "type=ADR&status=DECIDED", href: `/workspace/${W}/decisions?type=ADR&status=DECIDED`, dropped: [] };
const stale = { id: "v2", name: "Sam's decisions", page: "DECISIONS", query: "", href: `/workspace/${W}/decisions?view=v2`, dropped: ["owner"] };
const talk = { id: "v3", name: "All talk", page: "DISCUSSIONS", query: "", href: `/workspace/${W}/discussions`, dropped: [] };

function view(props: Partial<Parameters<typeof SavedViewsNav>[0]> = {}) {
  return <ChakraProvider value={uiSystem}><SavedViewsNav workspaceId={W} {...props} /></ChakraProvider>;
}

function setViews(views: unknown[]) {
  mocks.list = { data: { views, limit: 50 }, isLoading: false, error: null };
  mocks.actions = { create: mutation(), rename: mutation(), move: mutation(), remove: mutation() };
}

describe("SavedViewsNav", () => {
  beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); });
  afterEach(() => { cleanup(); mocks.search = ""; mocks.pathname = `/workspace/${W}/decisions`; });

  it("shows the FRD's empty state under Views", () => {
    setViews([]);
    render(view());
    expect(screen.getByText("Views")).toBeTruthy();
    expect(screen.getByText("Save the filters you use often. They’ll show here.")).toBeTruthy();
  });

  it("lists the member's views in order, each opening its page and filters, and marks the current one", () => {
    setViews([decided, stale, talk]);
    mocks.search = "status=DECIDED&type=ADR";
    render(view());
    const nav = screen.getByRole("navigation", { name: "Views" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([decided.href, stale.href, talk.href]);
    expect(links[0]!.getAttribute("aria-current")).toBe("page");
    expect(links[2]!.getAttribute("aria-current")).toBeNull();
    // A view whose filters no longer apply says so (FR-38).
    expect(links[1]!.textContent).toContain("opens without the Owner filter");
  });

  it("is hidden while the sidebar is collapsed and outside a workspace", () => {
    setViews([decided]);
    const { container, rerender } = render(view({ collapsed: true }));
    expect(container.textContent).toBe("");
    rerender(view({ workspaceId: undefined }));
    expect(container.textContent).toBe("");
  });

  it("moves, renames and deletes from each view's menu; the ends cannot move further", async () => {
    setViews([decided, talk]);
    const user = userEvent.setup();
    render(view());

    await user.click(screen.getByRole("button", { name: "Options for view Decided ADRs" }));
    expect((await screen.findByRole("menuitem", { name: "Move up" })).getAttribute("data-disabled")).not.toBeNull();
    await user.click(screen.getByRole("menuitem", { name: "Move down" }));
    expect(mocks.actions.move!.mutate).toHaveBeenCalledWith({ viewId: "v1", direction: "down" });

    await user.click(screen.getByRole("button", { name: "Options for view All talk" }));
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const rename = screen.getByRole("dialog", { name: "Rename view" });
    const field = within(rename).getByLabelText("Name");
    await user.clear(field);
    await user.click(within(rename).getByRole("button", { name: "Save name" }));
    expect(within(rename).getByRole("alert").textContent).toBe("Name the view.");
    expect(mocks.actions.rename!.mutate).not.toHaveBeenCalled();
    await user.type(field, "  Open threads ");
    await user.click(within(rename).getByRole("button", { name: "Save name" }));
    expect(mocks.actions.rename!.mutate).toHaveBeenCalledWith({ viewId: "v3", name: "Open threads" }, expect.anything());
    await user.click(within(rename).getByRole("button", { name: "Cancel" }));

    await user.click(screen.getByRole("button", { name: "Options for view All talk" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    const confirm = screen.getByRole("dialog", { name: "Delete this view?" });
    await user.click(within(confirm).getByRole("button", { name: "Delete view" }));
    expect(mocks.actions.remove!.mutate).toHaveBeenCalledWith({ viewId: "v3" }, expect.anything());
  }, 15_000); // Several menus and dialogs; slow on a busy runner.

  it("explains a failed move", () => {
    setViews([decided, talk]);
    mocks.actions.move!.error = { data: { code: "NOT_FOUND" }, message: "Saved view not found." };
    render(view());
    expect(screen.getByRole("alert").textContent).toBe("This view is no longer available.");
  });
});
