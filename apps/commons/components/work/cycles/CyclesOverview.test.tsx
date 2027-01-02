import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

import type { CycleList, CycleListItem, CycleSettings } from "@repo/validators/cycle";

const mocks = vi.hoisted(() => ({ list: null as CycleList | null, settings: null as CycleSettings | null }));

vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    cycle: {
      list: { useQuery: () => ({ data: mocks.list, error: null, isFetching: false, refetch: vi.fn() }) },
      settings: { useQuery: () => ({ data: mocks.settings, error: null }) },
      trend: { useQuery: () => ({ data: [], error: null }) },
    },
  },
}));

import { ChakraProvider } from "@chakra-ui/react";
import { openRowMenu } from "@/components/ui/rowMenu.testing";
import { uiSystem } from "@/lib/ui-system";
import { CyclesOverview } from "./CyclesOverview";

const view = () => render(<ChakraProvider value={uiSystem}><CyclesOverview workspaceId={workspaceId} /></ChakraProvider>);

const workspaceId = "c000000000000000000000001";
const item = (number: number, state: CycleListItem["state"], startsAt: string, endsAt: string, counts: Partial<CycleListItem> = {}): CycleListItem => ({
  id: `cycle${number}`, number, startsAt: new Date(startsAt), endsAt: new Date(endsAt), state, daysLeft: null, scope: 0, completed: 0, decisionsDelivered: 0, ...counts,
});

// Work FRD F10.2, FR-45: current with progress and throughput so far, upcoming, past, trend.
describe("CyclesOverview", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    mocks.settings = { enabled: true, weeks: 2, startDay: 1, timeZone: "UTC", rollover: true, canManage: true };
    mocks.list = {
      enabled: true,
      timeZone: "UTC",
      current: item(7, "current", "2027-01-04T00:00:00Z", "2027-01-18T00:00:00Z", { daysLeft: 6, scope: 8, completed: 2, decisionsDelivered: 1 }),
      upcoming: [item(8, "upcoming", "2027-01-18T00:00:00Z", "2027-02-01T00:00:00Z", { scope: 3 })],
      past: [item(6, "completed", "2026-12-21T00:00:00Z", "2027-01-04T00:00:00Z", { scope: 10, completed: 9, decisionsDelivered: 2 })],
    };
  });
  afterEach(cleanup);

  it("shows the current cycle with days left and progress, upcoming scope and past figures", async () => {
    view();
    expect(screen.getByRole("heading", { level: 1, name: "Cycles" })).toBeTruthy();
    expect(screen.getByText("2 weeks from Monday")).toBeTruthy();
    const current = screen.getByRole("region", { name: "Cycle 7" });
    expect(within(current).getByText(/· 6 days left$/)).toBeTruthy();
    expect(within(current).getByRole("progressbar", { name: "Cycle 7 progress" }).getAttribute("aria-valuenow")).toBe("25");
    expect(within(current).getByText("Decisions delivered").nextElementSibling?.textContent).toBe("1");
    expect(within(screen.getByRole("table", { name: "Upcoming cycles" })).getByText("3 tasks planned")).toBeTruthy();
    const past = within(screen.getByRole("table", { name: "Completed cycles" })).getAllByRole("row")[1]!;
    expect(within(past).getByRole("link", { name: "Cycle 6" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/cycles/6`);
    expect(past.textContent).toContain("9 / 10");
    const actions = within(await openRowMenu("Cycle 6"));
    expect(actions.getAllByRole("menuitem").map((entry) => entry.textContent?.trim())).toEqual(["Open", "View details", "View report", "Copy link"]);
    expect(screen.getByRole("link", { name: "Cycle settings" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/settings#cycles-title`);
    expect(screen.getByText("The trend starts after the first completed cycle.")).toBeTruthy();
  });

  it("says cycles are off, and keeps past reports when they were on before", () => {
    mocks.settings = { ...mocks.settings!, enabled: false, canManage: false };
    mocks.list = { enabled: false, timeZone: "UTC", current: null, upcoming: [], past: [] };
    view();
    expect(screen.getByText("Cycles are off. A manager can turn them on in workspace settings.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Cycle settings" })).toBeNull();
    cleanup();
    mocks.list = { enabled: false, timeZone: "UTC", current: null, upcoming: [], past: [item(6, "completed", "2026-12-21T00:00:00Z", "2027-01-04T00:00:00Z")] };
    view();
    expect(screen.getByText(/Past reports stay readable\./)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Cycle 6" })).toBeTruthy();
  });
});
