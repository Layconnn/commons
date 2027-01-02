import { ChakraProvider } from "@chakra-ui/react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PageListItem } from "@repo/validators/page";
import { uiSystem } from "@/lib/ui-system";

const W = "c000000000000000000000001";
const mocks = vi.hoisted(() => ({
  items: [] as unknown[],
  move: { mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null as unknown },
}));
vi.mock("@/hooks/usePage", () => ({
  usePageList: () => ({ data: { pages: [{ items: mocks.items, nextCursor: null }] } }),
  usePageActions: () => ({ move: mocks.move }),
}));

import { Breadcrumbs } from "./Breadcrumbs";
import { IconPicker } from "./IconPicker";
import { MoveDialog } from "./MoveDialog";

const item = (id: string, title: string, overrides: Partial<PageListItem> = {}): PageListItem => ({
  id, workspaceId: W, kind: "DOC", title, icon: null, access: "WORKSPACE", location: null, parentId: null, databaseId: null, owner: null,
  lastEditedAt: null, lastEditedLabel: null, createdAt: new Date(), isTemplate: false, archivedAt: null, archivedByLabel: null, verification: null, ...overrides,
});
const moving = { id: "c000000000000000000000010", workspaceId: W, title: "Runbook", access: "WORKSPACE" as const, parentId: null };

describe("MoveDialog (F2, FR-3)", () => {
  beforeEach(() => {
    mocks.move = { mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null };
    mocks.items = [
      item(moving.id, "Runbook"),
      item("c000000000000000000000011", "Specs"),
      item("c000000000000000000000012", "Mine", { access: "PRIVATE" }),
      item("c000000000000000000000013", "Row", { databaseId: "c000000000000000000000014" }),
      item("c000000000000000000000014", "Tracker", { kind: "DATABASE" }),
    ];
  });
  afterEach(cleanup);

  it("offers the top level and shared pages only, not the page itself, private pages, rows or databases", () => {
    render(<MoveDialog page={moving} onClose={vi.fn()} />);
    const options = within(screen.getByRole("listbox", { name: "Destinations" })).getAllByRole("option").map((option) => option.textContent);
    expect(options).toEqual(["Top of PagesTop level(current)", "Specs"]);
  });

  it("is a combobox: arrows choose, Enter moves the page under the chosen one", () => {
    const onClose = vi.fn();
    render(<MoveDialog page={moving} onClose={onClose} />);
    const input = screen.getByRole("combobox", { name: "Search pages" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).toBe(screen.getByRole("option", { name: /Specs/ }).id);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(mocks.move.mutate).toHaveBeenCalledWith({ pageId: moving.id, parentId: "c000000000000000000000011" }, expect.anything());
  });

  it("shows the server's reason when a move is refused", () => {
    mocks.move.error = { message: "A page can't be moved inside itself.", data: { code: "BAD_REQUEST" } };
    render(<MoveDialog page={moving} onClose={vi.fn()} />);
    expect(screen.getByRole("alert").textContent).toBe("A page can't be moved inside itself.");
  });

  it("keeps a private page among private pages", () => {
    render(<MoveDialog page={{ ...moving, access: "PRIVATE" }} onClose={vi.fn()} />);
    const options = within(screen.getByRole("listbox", { name: "Destinations" })).getAllByRole("option").map((option) => option.textContent);
    expect(options).toEqual(["Top of PrivateTop level(current)", "Mine"]);
  });
});

describe("Breadcrumbs (F1)", () => {
  afterEach(cleanup);

  it("links each ancestor (from Private on a private page), and names the current page", () => {
    const items = [{ id: "c000000000000000000000011", title: "", icon: "📚" }];
    const { rerender } = render(<Breadcrumbs workspaceId={W} items={items} current="Runbook" />);
    const nav = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(nav).getAllByRole("link").map((link) => link.textContent)).toEqual(["📚Untitled"]);
    expect(within(nav).getByText("Runbook").getAttribute("aria-current")).toBe("page");
    rerender(<Breadcrumbs workspaceId={W} items={items} current="Runbook" private />);
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(["Private", "📚Untitled"]);
    rerender(<Breadcrumbs workspaceId={W} items={[]} current="Runbook" />);
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).toBeNull();
  });
});

describe("IconPicker (FR-4)", () => {
  beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); });
  afterEach(cleanup);

  it("chooses one emoji, refuses anything else, and removes the icon", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(<ChakraProvider value={uiSystem}><IconPicker icon={null} pageTitle="Runbook" onChange={onChange} /></ChakraProvider>);
    await user.click(screen.getByRole("button", { name: "Add icon" }));
    await user.click(await screen.findByRole("button", { name: "Use 🚀" }));
    expect(onChange).toHaveBeenLastCalledWith("🚀");
    rerender(<ChakraProvider value={uiSystem}><IconPicker icon="🚀" pageTitle="Runbook" onChange={onChange} /></ChakraProvider>);
    await user.click(screen.getByRole("button", { name: "Change the icon of Runbook" }));
    await user.type(await screen.findByRole("textbox", { name: "Any emoji" }), "ab");
    await user.click(screen.getByRole("button", { name: "Use" }));
    expect(screen.getByRole("alert").textContent).toBe("Choose one emoji.");
    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });
});
