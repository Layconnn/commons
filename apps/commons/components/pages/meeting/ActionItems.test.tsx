import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChakraProvider } from "@chakra-ui/react";
import { cleanup, fireEvent, render as draw, screen, within } from "@testing-library/react";

import type { ActionItem } from "@repo/validators/meeting";

// My action items, a decision's Follow-ups and Done in "Needs you"
// (knowledge FRD, F14 steps 4 and 5; FR-68, FR-69).

const mocks = vi.hoisted(() => ({
  mine: [] as unknown[],
  followUps: [] as unknown[],
  mineInput: [] as boolean[],
  done: vi.fn(),
  convert: vi.fn(),
}));

vi.mock("./useMeeting", () => ({
  useMyActionItems: (includeDone: boolean) => {
    mocks.mineInput.push(includeDone);
    return { data: mocks.mine, isLoading: false, error: null, isFetching: false, refetch: vi.fn() };
  },
  useDecisionFollowUps: () => ({ data: mocks.followUps, isLoading: false, error: null }),
  useTaskDone: () => ({ mutate: mocks.done, isPending: false, error: null, variables: undefined }),
  meetingError: (error: unknown, fallback: string) => (error ? fallback : null),
}));
vi.mock("@/hooks/useWorkspace", () => ({ useWorkspaceList: () => ({ data: { items: [{ workspaceId: "w1", name: "Platform" }, { workspaceId: "w2", name: "Marketing" }] } }) }));
vi.mock("@/components/work/delivery/useDelivery", () => ({ deliveryError: () => null, useDeliveryActions: () => ({ convertActionItems: { mutate: mocks.convert, isPending: false, error: null } }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import { chooseRowAction } from "@/components/ui/rowMenu.testing";
import { uiSystem } from "@/lib/ui-system";
import { ActionItemsPage } from "./ActionItemsPage";
import { DecisionFollowUps } from "./DecisionFollowUps";
import { TaskNeedActions } from "./TaskNeedActions";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const render = (ui: React.ReactElement) => draw(ui, { wrapper: ({ children }) => <ChakraProvider value={uiSystem}>{children}</ChakraProvider> });
const now = new Date();
const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
const days = (count: number) => new Date(today.getTime() + count * 86_400_000);

const action = (overrides: Partial<ActionItem>): ActionItem => ({
  id: `ctask${Math.random().toString(36).slice(2, 12)}`, pageId: "cpage1", pageTitle: "Launch sync", workspaceId: "w1",
  blockId: "t1", text: "Book the venue", assignee: { id: "u1", label: "Ada", member: true }, dueOn: null, checked: false, checkedAt: null,
  decision: null, can: { tick: true }, ...overrides,
});

describe("ActionItemsPage", () => {
  beforeEach(() => { mocks.mine = []; mocks.mineInput = []; });
  afterEach(() => { cleanup(); vi.clearAllMocks(); });

  it("groups open items by when they are due, links each to its line, and marks done and converts from here", async () => {
    mocks.mine = [
      action({ id: "a", text: "Overdue thing", dueOn: days(-2) }),
      action({ id: "b", text: "Today thing", dueOn: today }),
      action({ id: "c", text: "Later thing", dueOn: days(5), workspaceId: "w2" }),
      action({ id: "d", text: "Someday thing" }),
    ];
    render(<ActionItemsPage />);
    expect(screen.getByRole("heading", { level: 1, name: "My action items" })).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual(["Overdue · 1", "Today · 1", "Upcoming · 1", "No due date · 1"]);
    const overdue = screen.getByRole("table", { name: "Overdue" });
    expect(within(overdue).getByRole("link", { name: "Overdue thing" }).getAttribute("href")).toBe("/workspace/w1/pages/cpage1#b-t1");
    expect(within(screen.getByRole("table", { name: "Upcoming" })).getByText("Marketing")).toBeTruthy();
    fireEvent.click(within(overdue).getByRole("button", { name: "Mark done: Overdue thing" }));
    fireEvent.click(screen.getByRole("button", { name: "Mark as done" }));
    expect(mocks.done.mock.calls[0]![0]).toEqual({ taskId: "a", done: true });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await chooseRowAction("Later thing", "Convert to task");
    fireEvent.click(screen.getByRole("button", { name: "Convert" }));
    expect(mocks.convert.mock.calls[0]![0]).toEqual({ workspaceId: "w2", pageId: "cpage1", blockIds: ["t1"], all: false });
  });

  it("shows the empty state, and asks for done items with Done too", () => {
    render(<ActionItemsPage />);
    expect(screen.getByText("Nothing assigned to you. Action items are to-dos with your @name in a page.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done too" }));
    expect(mocks.mineInput.at(-1)).toBe(true);
  });
});

describe("DecisionFollowUps", () => {
  afterEach(() => { cleanup(); vi.clearAllMocks(); });

  it("lists follow-ups with owner, due date and done count; nothing when there are none", () => {
    mocks.followUps = [];
    const { container, rerender } = render(<DecisionFollowUps workspaceId="w1" decisionId="d1" />);
    expect(container.textContent).toBe("");
    mocks.followUps = [action({ id: "a", checked: true, text: "Send the memo" }), action({ id: "b", assignee: null, text: "Update the roadmap", dueOn: days(3) })];
    rerender(<DecisionFollowUps workspaceId="w1" decisionId="d1" />);
    expect(screen.getByRole("heading", { name: "Follow-ups · 1 of 2 done" })).toBeTruthy();
    const list = screen.getByRole("list", { name: "Follow-ups" });
    expect(within(list).getByText("No owner")).toBeTruthy();
    expect((within(list).getByRole("checkbox", { name: "Done: Send the memo" }) as HTMLInputElement).checked).toBe(true);
  });
});

describe("TaskNeedActions", () => {
  afterEach(() => { cleanup(); vi.clearAllMocks(); });

  it("Done ticks the item", () => {
    render(<TaskNeedActions taskId="t9" title="Launch sync" />);
    fireEvent.click(screen.getByRole("button", { name: "Mark action item done: Launch sync" }));
    expect(mocks.done).toHaveBeenCalledWith({ taskId: "t9", done: true });
  });
});
