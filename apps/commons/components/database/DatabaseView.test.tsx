import { ChakraProvider } from "@chakra-ui/react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DatabaseInfo, DatabaseRow } from "@repo/validators/database";
import type { PageMeta } from "@repo/validators/page";
import { uiSystem } from "@/lib/ui-system";

const W = "c000000000000000000000001";
const D = "c000000000000000000000002";
const mutation = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), reset: vi.fn(), isPending: false, error: null });
const mocks = vi.hoisted(() => ({
  info: null as unknown,
  rows: [] as unknown[],
  rowCalls: [] as Array<{ viewId: string | undefined; filters: unknown[]; sorts: unknown[] }>,
  actions: {} as Record<string, { mutate: ReturnType<typeof vi.fn> }>,
}));
vi.mock("@/hooks/useDatabase", () => ({
  useDatabase: () => ({ data: mocks.info, error: null, isFetching: false, refetch: vi.fn() }),
  useDatabaseRows: (_databaseId: string, viewId: string | undefined, adHoc: { filters: unknown[]; sorts: unknown[] }) => {
    mocks.rowCalls.push({ viewId, filters: adHoc.filters, sorts: adHoc.sorts });
    return { data: { pages: [{ rows: mocks.rows, nextCursor: null, total: mocks.rows.length }] }, error: null, hasNextPage: false, isFetching: false, isFetchingNextPage: false };
  },
  useDatabaseActions: () => mocks.actions,
  useDatabasePickers: () => ({ workspaceId: W, meId: "u1", members: [{ id: "u1", label: "Ada", username: "ada" }], decisions: [] }),
}));

import { DatabaseView } from "./DatabaseView";

const info = (overrides: Partial<DatabaseInfo> = {}): DatabaseInfo => ({
  id: D, workspaceId: W, title: "Vendors", icon: null, rowCount: 2, canEdit: true,
  schema: {
    properties: [
      { id: "title", name: "Title", type: "title" },
      { id: "p_status", name: "Status", type: "select", options: [{ id: "o_new", label: "New", color: "blue" }, { id: "o_won", label: "Won", color: "green" }] },
      { id: "p_signed", name: "Signed", type: "checkbox" },
    ],
  },
  views: [
    { id: "c000000000000000000000010", name: "Table", type: "TABLE", filters: [], sorts: [], groupBy: null, hidden: [], cardProps: [], position: "5" },
    { id: "c000000000000000000000011", name: "Pipeline", type: "BOARD", filters: [], sorts: [], groupBy: "p_status", hidden: [], cardProps: [], position: "6" },
  ],
  ...overrides,
});

const row = (id: string, title: string, cells: DatabaseRow["cells"] = {}): DatabaseRow => ({
  id, title, icon: null, position: id.slice(-1), cells, createdAt: new Date(), lastEditedAt: null,
});

const page = { id: D, workspaceId: W, kind: "DATABASE" } as PageMeta;
const view = () => render(<ChakraProvider value={uiSystem}><DatabaseView page={page} /></ChakraProvider>);

describe("DatabaseView", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    window.localStorage.clear();
    mocks.info = info();
    mocks.rows = [
      row("c000000000000000000000021", "Acme", { p_status: { type: "select", value: "o_new" }, p_signed: null }),
      row("c000000000000000000000022", "", { p_status: null, p_signed: { type: "checkbox", value: true } }),
    ];
    mocks.rowCalls = [];
    mocks.actions = Object.fromEntries(["updateSchema", "addRow", "setCell", "moveRow", "createView", "updateView", "deleteView", "reorderViews", "trashRow"].map((name) => [name, mutation()]));
  });
  afterEach(cleanup);

  it("shows rows in an ARIA grid with one column per property (FR-48)", () => {
    view();
    const grid = screen.getByRole("grid", { name: "Vendors table" });
    const headers = within(grid).getAllByRole("columnheader").map((header) => header.textContent);
    expect(headers.slice(0, 3)).toEqual(["Title, Title", "Status, Select", "Signed, Checkbox"]);
    const rows = within(grid).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getAllByRole("gridcell")[1]!.textContent).toBe("New");
    expect(within(rows[1]!).getAllByRole("gridcell")[0]!.textContent).toBe("Untitled");
    expect(screen.getByRole("status", { name: "" }).textContent ?? "").toContain("2 rows");
  });

  it("moves with arrows and edits a cell with Enter (FR-48)", async () => {
    const user = userEvent.setup();
    view();
    const grid = screen.getByRole("grid");
    const first = within(grid).getAllByRole("row")[1]!;
    const titleCell = within(first).getAllByRole("gridcell")[0]!;
    titleCell.focus();
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(within(first).getAllByRole("gridcell")[1]);
    await user.keyboard("{ArrowLeft}{Enter}");
    const input = within(titleCell).getByRole("textbox", { name: "Title" });
    await user.clear(input);
    await user.type(input, "Acme Corp{Enter}");
    expect(mocks.actions.setCell!.mutate).toHaveBeenCalledWith({ rowId: "c000000000000000000000021", propertyId: "title", value: { type: "text", value: "Acme Corp" } });
  });

  it("ticks a checkbox with Space and cancels an edit with Escape", async () => {
    const user = userEvent.setup();
    view();
    const first = within(screen.getByRole("grid")).getAllByRole("row")[1]!;
    const [title, , signed] = within(first).getAllByRole("gridcell");
    signed!.focus();
    await user.keyboard(" ");
    expect(mocks.actions.setCell!.mutate).toHaveBeenCalledWith({ rowId: "c000000000000000000000021", propertyId: "p_signed", value: { type: "checkbox", value: true } });
    title!.focus();
    await user.keyboard("{Enter}");
    await user.keyboard("{Escape}");
    expect(within(title!).queryByRole("textbox")).toBeNull();
    expect(mocks.actions.setCell!.mutate).toHaveBeenCalledTimes(1);
  });

  it("adds a row with + New and remembers the last view on this device (FR-46, FR-50)", async () => {
    const user = userEvent.setup();
    view();
    await user.click(screen.getByRole("button", { name: "New" }));
    expect(mocks.actions.addRow!.mutate).toHaveBeenCalledWith({ databaseId: D }, expect.anything());
    await user.click(screen.getByRole("tab", { name: "Pipeline" }));
    expect(window.localStorage.getItem(`commons:database-view:${D}`)).toBe("c000000000000000000000011");
    expect(mocks.rowCalls.at(-1)?.viewId).toBe("c000000000000000000000011");
    expect(screen.getByRole("region", { name: "Vendors board, grouped by Status" })).toBeTruthy();
  });

  it("has every row action in a menu, each change with its dialog", async () => {
    const user = userEvent.setup();
    view();
    await user.click(screen.getByRole("button", { name: "Actions for Acme" }));
    expect((await screen.findAllByRole("menuitem")).map((entry) => entry.textContent?.trim())).toEqual(["Open as page", "Rename", "Move row", "Copy link", "Move to trash"]);
    await user.click(screen.getByRole("menuitem", { name: "Move to trash" }));
    const dialog = await screen.findByRole("dialog", { name: "Move this row to the trash?" });
    expect(mocks.actions.trashRow!.mutate).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Move to trash" }));
    expect(mocks.actions.trashRow!.mutate).toHaveBeenCalledWith({ pageId: "c000000000000000000000021" }, expect.any(Object));
  });

  it("lets readers browse but not change anything (FRD Permissions)", () => {
    mocks.info = info({ canEdit: false });
    view();
    expect(screen.queryByRole("button", { name: "New" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add view" })).toBeNull();
    const cells = within(screen.getByRole("grid")).getAllByRole("gridcell");
    expect(cells[0]!.getAttribute("aria-readonly")).toBe("true");
  });

  it("shows the empty state when there are no rows", () => {
    mocks.rows = [];
    view();
    expect(screen.getByText("No rows yet. Choose + New to add one.")).toBeTruthy();
  });
});
