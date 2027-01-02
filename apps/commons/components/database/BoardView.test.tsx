import { ChakraProvider } from "@chakra-ui/react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DatabaseInfo, DatabaseRow, DatabaseViewDef, PropertyDef } from "@repo/validators/database";
import type { DatabaseActions, DatabasePickers } from "@/hooks/useDatabase";
import { uiSystem } from "@/lib/ui-system";

import { BoardView, boardColumns, columnKeyOf } from "./BoardView";

const W = "c000000000000000000000001";
const status: PropertyDef = { id: "p_status", name: "Status", type: "select", options: [{ id: "o_new", label: "New", color: "blue" }, { id: "o_won", label: "Won", color: "green" }] };
const info: DatabaseInfo = {
  id: "c000000000000000000000002", workspaceId: W, title: "Vendors", icon: null, rowCount: 3, canEdit: true,
  schema: { properties: [{ id: "title", name: "Title", type: "title" }, status, { id: "p_owner", name: "Owner", type: "person" }] },
  views: [],
};
const board: DatabaseViewDef = { id: "c000000000000000000000011", name: "Pipeline", type: "BOARD", filters: [], sorts: [], groupBy: "p_status", hidden: [], cardProps: ["p_owner"], position: "5" };
const row = (id: string, title: string, cells: DatabaseRow["cells"]): DatabaseRow => ({ id, title, icon: null, position: id.slice(-1), cells, createdAt: new Date(), lastEditedAt: null });
const rows = [
  row("c000000000000000000000021", "Acme", { p_status: { type: "select", value: "o_new" }, p_owner: { type: "personView", value: "u1", label: "Ada" } }),
  row("c000000000000000000000022", "Globex", { p_status: { type: "select", value: "o_won" }, p_owner: null }),
  row("c000000000000000000000023", "Initech", { p_status: null, p_owner: null }),
];
const pickers: DatabasePickers = { workspaceId: W, meId: "u1", members: [{ id: "u1", label: "Ada", username: "ada" }], decisions: [] };

describe("BoardView", () => {
  const onCommit = vi.fn();
  const onAdd = vi.fn();
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    onCommit.mockReset();
    onAdd.mockReset();
  });
  afterEach(cleanup);

  const view = (overrides: Partial<{ view: DatabaseViewDef; canEdit: boolean }> = {}) => render(<ChakraProvider value={uiSystem}>
    <BoardView workspaceId={W} info={info} view={overrides.view ?? board} rows={rows} canEdit={overrides.canEdit ?? true}
      actions={{ updateView: { mutate: vi.fn() } } as unknown as DatabaseActions} pickers={pickers} onCommit={onCommit} onAdd={onAdd} onAddProperty={vi.fn()} />
  </ChakraProvider>);

  it("groups cards into one column per option, in order, plus No value (FR-49)", () => {
    expect(boardColumns(status, rows).map((column) => column.label)).toEqual(["New", "Won", "No value"]);
    expect(rows.map((item) => columnKeyOf(status, item))).toEqual(["o_new", "o_won", "__none"]);
    expect(boardColumns({ id: "c", name: "Done", type: "checkbox" }, rows).map((column) => column.label)).toEqual(["Checked", "Not checked"]);
    view();
    const columns = screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent);
    expect(columns).toEqual(["New1", "Won1", "No value1"]);
    const acme = screen.getByRole("article", { name: "Acme" });
    // Chosen card properties show on the card.
    expect(acme.textContent).toContain("Ada");
    expect(within(acme).getByRole("link", { name: "Acme" }).getAttribute("href")).toBe(`/workspace/${W}/pages/c000000000000000000000021`);
  });

  it("moves a card from its menu and adds a card to a column (FR-49)", async () => {
    const user = userEvent.setup();
    view();
    await user.click(screen.getByRole("button", { name: "Actions for Acme" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move to a column" }));
    const dialog = await screen.findByRole("dialog", { name: "Move to a column" });
    await user.selectOptions(within(dialog).getByRole("combobox", { name: "Move to" }), "Won");
    await user.click(within(dialog).getByRole("button", { name: "Move" }));
    expect(onCommit).toHaveBeenCalledWith(rows[0], status, { type: "select", value: "o_won" });
    await user.click(screen.getByRole("button", { name: "New in No value" }));
    expect(onAdd).toHaveBeenCalledWith({ p_status: null });
  });

  it("asks for a grouping property when the view has none", () => {
    view({ view: { ...board, groupBy: null } });
    expect(screen.getByText("Choose a select, person or checkbox property to group this board by.")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Group by" })).toBeTruthy();
  });

  it("shows readers the board without moving or adding", async () => {
    view({ canEdit: false });
    await userEvent.setup().click(screen.getByRole("button", { name: "Actions for Acme" }));
    expect((await screen.findAllByRole("menuitem")).map((entry) => entry.textContent?.trim())).toEqual(["Open as page", "Copy link"]);
    expect(screen.queryByRole("button", { name: /^New in/ })).toBeNull();
  });
});
