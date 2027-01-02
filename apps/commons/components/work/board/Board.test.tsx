import { ChakraProvider } from "@chakra-ui/react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BoardResult, TaskListItem } from "@repo/validators/task";
import { chooseRowAction } from "@/components/ui/rowMenu.testing";
import { uiSystem } from "@/lib/ui-system";

const W = "c000000000000000000000001";
const mocks = vi.hoisted(() => ({
  board: null as unknown,
  mutate: vi.fn(),
  invalidate: vi.fn(async () => undefined),
  formDefaults: null as unknown,
}));

vi.mock("next/link", () => ({ default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a> }));
vi.mock("@/components/work/tasks/TaskForm", () => ({
  TaskForm: ({ defaults }: { defaults: unknown }) => { mocks.formDefaults = defaults; return <div role="dialog" aria-label="New task" />; },
}));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({ task: { board: { invalidate: mocks.invalidate } } }),
    task: {
      board: { useQuery: () => ({ data: mocks.board, isLoading: false, error: null, isFetching: false, refetch: vi.fn() }) },
      move: { useMutation: () => ({ mutate: mocks.mutate, isPending: false }) },
    },
  },
}));

import { Board } from "./Board";
import { dropIndex } from "./BoardColumn";

function card(id: string, key: string, status: TaskListItem["status"]): TaskListItem {
  return {
    id, workspaceId: W, key, number: Number(key.split("-")[1]), title: `Ship ${key}`, status, priority: "HIGH", estimate: null, position: key,
    assignee: { id: "c000000000000000000000009", label: "Ada Lovelace", avatarKey: null, member: true }, dueOn: null,
    decision: { id: "c000000000000000000000077", number: 7, question: "Use PostgreSQL for search?", status: "DECIDED" },
    project: null, cycle: null, pullRequest: null, createdAt: new Date(), updatedAt: new Date(),
  };
}

const T1 = "c0000000000000000000000a1";
const T2 = "c0000000000000000000000a2";
const T3 = "c0000000000000000000000a3";

function data(): BoardResult {
  return {
    group: "status",
    truncated: false,
    columns: [
      { value: "TODO", label: "Todo", count: 2, cards: [card(T1, "COM-1", "TODO"), card(T2, "COM-2", "TODO")], more: false },
      { value: "IN_PROGRESS", label: "In progress", count: 1, cards: [card(T3, "COM-3", "IN_PROGRESS")], more: false },
      { value: "DONE", label: "Done", count: 0, cards: [], more: false },
    ],
  };
}

const view = () => render(<ChakraProvider value={uiSystem}><Board workspaceId={W} filters={{ project: "c000000000000000000000055" }} group="status" newTaskDefaults={{ projectId: "c000000000000000000000055", decisionId: "c000000000000000000000077" }} label="Search board" /></ChakraProvider>);
const live = () => document.querySelector("[aria-live=polite]")!;
const cardLink = (key: string) => screen.getByRole("link", { name: new RegExp(`^${key} `) });

describe("Board (F9, FR-35, FR-36)", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    mocks.board = data();
    mocks.mutate.mockReset();
    mocks.formDefaults = null;
  });
  afterEach(cleanup);

  it("shows one column per status with counts, and cards with key, title, priority, decision and assignee", () => {
    view();
    const region = screen.getByRole("region", { name: "Search board, grouped by status, 3 tasks" });
    const todo = within(region).getByRole("region", { name: "Todo" });
    expect(within(todo).getByLabelText("2 tasks")).toBeTruthy();
    expect(within(todo).getAllByRole("article")).toHaveLength(2);
    const first = within(todo).getAllByRole("article")[0]!;
    expect(within(first).getByRole("link", { name: "COM-1 Ship COM-1" }).getAttribute("href")).toBe(`/workspace/${W}/tasks/COM-1`);
    expect(within(first).getByText("High")).toBeTruthy();
    expect(within(first).getByText("D7")).toBeTruthy();
    expect(within(first).getByText("Assigned to Ada Lovelace")).toBeTruthy();
    expect(within(region).getByRole("region", { name: "Done" }).textContent).toContain("No tasks");
  });

  it("moves a card with the keyboard: Space picks up, arrows move, Space drops, each step announced", () => {
    view();
    const link = cardLink("COM-1");
    link.focus();
    fireEvent.keyDown(link, { key: " " });
    expect(live().textContent).toContain("COM-1 picked up. COM-1, Todo, position 1 of 2.");
    fireEvent.keyDown(cardLink("COM-1"), { key: "ArrowRight" });
    expect(live().textContent).toBe("COM-1, In progress, position 1 of 2");
    fireEvent.keyDown(cardLink("COM-1"), { key: "ArrowDown" });
    expect(live().textContent).toBe("COM-1, In progress, position 2 of 2");
    // While picked up, the card shows where it would land.
    expect(within(screen.getByRole("region", { name: "In progress" })).getAllByRole("article").map((article) => article.getAttribute("aria-label"))).toEqual(["COM-3", "COM-1"]);
    fireEvent.keyDown(cardLink("COM-1"), { key: " " });
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.mutate.mock.calls[0]![0]).toEqual({ workspaceId: W, taskId: T1, status: "IN_PROGRESS", beforeId: T3, afterId: null });
    expect(live().textContent).toBe("COM-1 dropped. COM-1, In progress, position 2 of 2.");
  });

  it("Escape puts a picked-up card back without a request", () => {
    view();
    const link = cardLink("COM-2");
    fireEvent.keyDown(link, { key: " " });
    fireEvent.keyDown(cardLink("COM-2"), { key: "ArrowUp" });
    fireEvent.keyDown(cardLink("COM-2"), { key: "Escape" });
    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(live().textContent).toContain("COM-2 put back.");
    expect(within(screen.getByRole("region", { name: "Todo" })).getAllByRole("article").map((article) => article.getAttribute("aria-label"))).toEqual(["COM-1", "COM-2"]);
  });

  it("shows the move at once and puts the card back with a message when the server refuses", () => {
    view();
    fireEvent.keyDown(cardLink("COM-1"), { key: " " });
    fireEvent.keyDown(cardLink("COM-1"), { key: "ArrowRight" });
    fireEvent.keyDown(cardLink("COM-1"), { key: " " });
    expect(within(screen.getByRole("region", { name: "In progress" })).getAllByRole("article")).toHaveLength(2);
    const options = mocks.mutate.mock.calls[0]![1] as { onError: (error: Error) => void };
    act(() => options.onError(new Error("Task not found.")));
    expect(screen.getByRole("alert").textContent).toBe("That move didn't save: Task not found.");
    expect(within(screen.getByRole("region", { name: "In progress" })).getAllByRole("article")).toHaveLength(1);
  });

  it("a column's + opens the task form with the column's status and the page's defaults (FR-34)", () => {
    view();
    fireEvent.click(screen.getByRole("button", { name: "New task in Done" }));
    expect(screen.getByRole("dialog", { name: "New task" })).toBeTruthy();
    expect(mocks.formDefaults).toEqual({ projectId: "c000000000000000000000055", decisionId: "c000000000000000000000077", status: "DONE" });
  });

  it("has a menu of actions on every card, with a move that needs no dragging", async () => {
    view();
    expect(screen.getAllByRole("button", { name: /^Actions for COM-\d/ })).toHaveLength(3);
    await chooseRowAction("COM-1 Ship COM-1", "Move on the board");
    const dialog = await screen.findByRole("dialog", { name: "Move COM-1" });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Column" }), { target: { value: "IN_PROGRESS" } });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Place" }), { target: { value: "bottom" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Move" }));
    expect(mocks.mutate.mock.calls[0]![0]).toEqual({ workspaceId: W, taskId: T1, status: "IN_PROGRESS", beforeId: T3, afterId: null });
    expect(live().textContent).toBe("COM-1 moved to In progress.");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says when the board is cut off at 500 tasks", () => {
    mocks.board = { ...data(), truncated: true };
    view();
    expect(screen.getByText("This board shows the first 500 tasks. Narrow the filters to see the rest.")).toBeTruthy();
  });
});

describe("drop index", () => {
  it("lands before the first card whose middle is below the pointer", () => {
    expect(dropIndex([10, 50, 90], 5)).toBe(0);
    expect(dropIndex([10, 50, 90], 60)).toBe(2);
    expect(dropIndex([10, 50, 90], 200)).toBe(3);
    expect(dropIndex([], 10)).toBe(0);
  });
});
