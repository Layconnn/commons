import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DatabaseSchema } from "@repo/validators/database";

import { FilterBar } from "./FilterBar";
import { SortMenu } from "./SortMenu";

const schema: DatabaseSchema = {
  properties: [
    { id: "title", name: "Title", type: "title" },
    { id: "p_score", name: "Score", type: "number" },
    { id: "p_status", name: "Status", type: "select", options: [{ id: "o_new", label: "New", color: "blue" }] },
    { id: "p_decision", name: "Decision", type: "decision" },
  ],
};
const pickers = { workspaceId: "c000000000000000000000001", meId: "u1", members: [{ id: "u1", label: "Ada", username: "ada" }], decisions: [] };

describe("FilterBar and SortMenu", () => {
  afterEach(cleanup);

  it("offers each type's operators and resets a filter when its property changes (FR-48)", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<FilterBar schema={schema} pickers={pickers} filters={[{ propertyId: "p_score", op: "gt", value: 3 }]} onChange={onChange} />);
    const condition = screen.getByRole("combobox", { name: "Filter 1 condition" });
    expect([...condition.querySelectorAll("option")].map((option) => option.textContent)).toEqual(["=", "≠", "<", ">", "is empty"]);
    expect((screen.getByRole("spinbutton", { name: "Filter 1 value" }) as HTMLInputElement).value).toBe("3");
    await user.selectOptions(screen.getByRole("combobox", { name: "Filter 1 property" }), "p_decision");
    expect(onChange).toHaveBeenLastCalledWith([{ propertyId: "p_decision", op: "statusIs", value: null }]);
    await user.click(screen.getByRole("button", { name: "Add filter" }));
    expect(onChange).toHaveBeenLastCalledWith([{ propertyId: "p_score", op: "gt", value: 3 }, { propertyId: "title", op: "contains", value: null }]);
    await user.click(screen.getByRole("button", { name: "Remove filter 1" }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it("adds up to three sorts, each property once (FR-48)", () => {
    const onChange = vi.fn();
    render(<SortMenu schema={schema} sorts={[{ propertyId: "title", direction: "asc" }, { propertyId: "p_score", direction: "desc" }, { propertyId: "p_status", direction: "asc" }]} onChange={onChange} />);
    expect((screen.getByRole("button", { name: "Add sort" }) as HTMLButtonElement).disabled).toBe(true);
    const second = screen.getByRole("combobox", { name: "Sort 2 property" });
    expect([...second.querySelectorAll("option")].map((option) => option.textContent)).toEqual(["Score", "Decision"]);
  });
});
