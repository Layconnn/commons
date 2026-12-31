import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import type { CycleList, CycleListItem } from "@repo/validators/cycle";

const mocks = vi.hoisted(() => ({ list: null as CycleList | null, mutate: vi.fn() }));

vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({ task: { get: { invalidate: vi.fn() } }, cycle: { invalidate: vi.fn() } }),
    cycle: { list: { useQuery: () => ({ data: mocks.list }) } },
    task: { update: { useMutation: () => ({ mutate: mocks.mutate, isPending: false, error: null }) } },
  },
}));

import { CycleField, cycleOptions } from "./CycleField";

const workspaceId = "c000000000000000000000001";
const taskId = "c000000000000000000000002";
const item = (number: number, state: CycleListItem["state"], startsAt: string, endsAt: string): CycleListItem => ({
  id: `cycle${number}`, number, startsAt: new Date(startsAt), endsAt: new Date(endsAt), state, daysLeft: null, scope: 0, completed: 0, decisionsDelivered: 0,
});
const list = (): CycleList => ({
  enabled: true,
  timeZone: "UTC",
  current: item(7, "current", "2027-01-04T00:00:00Z", "2027-01-18T00:00:00Z"),
  upcoming: [item(8, "upcoming", "2027-01-18T00:00:00Z", "2027-02-01T00:00:00Z"), item(9, "upcoming", "2027-02-01T00:00:00Z", "2027-02-15T00:00:00Z")],
  past: [item(6, "completed", "2026-12-21T00:00:00Z", "2027-01-04T00:00:00Z")],
});

// Work FRD F10.4, FR-40: Current, Next or any upcoming cycle, never a completed one.
describe("CycleField", () => {
  beforeEach(() => { mocks.list = list(); mocks.mutate.mockReset(); });
  afterEach(cleanup);

  it("offers Current, Next and later cycles with their dates", () => {
    const options = cycleOptions(list(), null).map((option) => option.label);
    expect(options[0]).toMatch(/^Current · Cycle 7 \(4 to 17 Jan( 2027)?\)$/);
    expect(options[1]).toMatch(/^Next · Cycle 8 \(18 to 31 Jan( 2027)?\)$/);
    expect(options[2]).toMatch(/^Cycle 9 \(1 to 14 Feb( 2027)?\)$/);
  });

  it("shows a completed cycle the task is still in, but not as a choice", () => {
    const options = cycleOptions(list(), "cycle6");
    expect(options.at(-1)).toEqual({ id: "cycle6", label: "Cycle 6 (completed)", disabled: true });
  });

  it("plans the task into a cycle through task.update, and links to the cycle", () => {
    render(<CycleField workspaceId={workspaceId} taskId={taskId} cycleId="cycle7" />);
    expect(screen.getByRole("link", { name: "Open Cycle 7" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/cycles/7`);
    fireEvent.change(screen.getByRole("combobox", { name: "Cycle" }), { target: { value: "cycle8" } });
    expect(mocks.mutate).toHaveBeenCalledWith({ workspaceId, taskId, cycleId: "cycle8" });
    fireEvent.change(screen.getByRole("combobox", { name: "Cycle" }), { target: { value: "" } });
    expect(mocks.mutate).toHaveBeenLastCalledWith({ workspaceId, taskId, cycleId: null });
  });

  it("hides itself when cycles are off and the task has none", () => {
    mocks.list = { ...list(), enabled: false, current: null, upcoming: [] };
    const { container } = render(<CycleField workspaceId={workspaceId} taskId={taskId} cycleId={null} />);
    expect(container.innerHTML).toBe("");
  });
});
