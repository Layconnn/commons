import { ChakraProvider, defaultSystem } from "@chakra-ui/react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ActionModal } from "@/components/common/ActionModal";

import { DataTable } from "./DataTable";

afterEach(cleanup);

type Plan = { id: string; name: string; owner: string };
const plans: Plan[] = [{ id: "a", name: "Launch plan", owner: "Maya Okafor" }, { id: "b", name: "Hiring plan", owner: "Sam Adeyemi" }];

function Plans({ onRemove }: { onRemove: () => void }) {
  const [removing, setRemoving] = useState<Plan | null>(null);
  return <ChakraProvider value={defaultSystem}>
    <DataTable label="Plans" rows={plans} rowKey={(plan) => plan.id} rowName={(plan) => plan.name}
      columns={[{ key: "name", header: "Plan", cell: (plan) => plan.name }, { key: "owner", header: "Owner", from: "lg", cell: (plan) => plan.owner }]}
      button={(plan) => ({ key: "edit", label: "Edit", icon: Pencil, href: `/plans/${plan.id}` })}
      actions={(plan) => [{ key: "remove", label: "Remove", icon: Trash2, danger: true, onSelect: () => setRemoving(plan) }]} />
    {removing ? <ActionModal title={`Remove ${removing.name}?`} confirmLabel="Remove plan" danger onClose={() => setRemoving(null)} onConfirm={onRemove} /> : null}
  </ChakraProvider>;
}

async function openMenu(name: string) {
  fireEvent.click(screen.getByRole("button", { name: `Actions for ${name}` }));
  return screen.findByRole("menu");
}

describe("DataTable", () => {
  it("is a table with one line a row, and never lets a value wrap", () => {
    render(<Plans onRemove={vi.fn()} />);
    const table = screen.getByRole("table", { name: "Plans" });
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    const values = [...table.querySelectorAll("tbody th > div, tbody td:not(:last-child) > div")];
    expect(values).toHaveLength(4);
    for (const value of values) expect(value.className).toContain("truncate");
  });

  it("gives each row its action and a menu of all of them, each named after the item", async () => {
    render(<Plans onRemove={vi.fn()} />);
    expect(screen.getByRole("link", { name: "Edit: Launch plan" }).getAttribute("href")).toBe("/plans/a");
    const menu = await openMenu("Hiring plan");
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent?.trim())).toEqual(["Edit", "View details", "Remove"]);
  });

  it("opens an action's own dialog, and runs it only once confirmed", async () => {
    const onRemove = vi.fn();
    render(<Plans onRemove={onRemove} />);
    fireEvent.click(within(await openMenu("Launch plan")).getByRole("menuitem", { name: "Remove" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove Launch plan?" });
    // A destructive action starts on Cancel, so a stray Enter does nothing.
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" })));
    expect(onRemove).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove plan" }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it("shows every value in full in View details, also those with no room in the row", async () => {
    render(<Plans onRemove={vi.fn()} />);
    fireEvent.click(within(await openMenu("Hiring plan")).getByRole("menuitem", { name: "View details" }));
    const dialog = await screen.findByRole("dialog", { name: "Hiring plan" });
    expect(within(dialog).getByText("Owner")).toBeTruthy();
    expect(within(dialog).getByText("Sam Adeyemi")).toBeTruthy();
  });
});
