import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import type { CycleReport } from "@repo/validators/cycle";

vi.mock("@/lib/trpc/api-client", () => ({ trpc: { cycle: { report: { useQuery: () => ({ data: null, error: null }) } } } }));

import { burnUpSummary } from "./BurnUpChart";
import { cycleDates, daysLeftLabel, leadLabel } from "./cycleFormat";
import { CycleReportView } from "./CycleReport";
import { trendSummary, TrendChart } from "./TrendChart";

const workspaceId = "c000000000000000000000001";

function report(overrides: Partial<CycleReport> = {}): CycleReport {
  return {
    cycle: { id: "c1", number: 7, startsAt: new Date("2027-01-04T00:00:00Z"), endsAt: new Date("2027-01-18T00:00:00Z"), completed: true },
    tasks: { scopeAtStart: 8, added: 2, completed: 6, canceled: 1, carriedOver: 3, completion: 67 },
    burnUp: [
      { day: "2027-01-04", scope: 8, started: 1, done: 0 },
      { day: "2027-01-05", scope: 9, started: 3, done: 2 },
      { day: "2027-01-17", scope: 9, started: 0, done: 6 },
    ],
    throughput: {
      served: 3, advanced: 2, delivered: 1, decided: 2, medianLeadDays: 4.5, completedWithDecision: 83,
      deliveredDecisions: [{ id: "d1", number: 12, question: "Use Postgres for search?", leadDays: 4.5 }],
    },
    people: [
      { member: { id: "u1", label: "Ada Lovelace", avatarKey: null, member: true }, label: "Ada Lovelace", assigned: 5, completed: 4 },
      { member: null, label: "No one", assigned: 4, completed: 2 },
    ],
    notEnoughData: false,
    ...overrides,
  };
}

const statValue = (scope: HTMLElement, label: string) => within(scope).getByText(label).nextElementSibling?.textContent;

// Work FRD F11, FR-43, FR-44: totals, burn-up with a table, decision throughput, people.
describe("CycleReportView", () => {
  afterEach(cleanup);

  it("shows the task totals, decision throughput and delivered decisions", () => {
    render(<CycleReportView workspaceId={workspaceId} report={report()} />);
    expect(screen.getByText(/frozen when the cycle completed/)).toBeTruthy();
    const totals = screen.getByRole("region", { name: "Tasks" });
    for (const [label, value] of [["Scope at start", "8"], ["Added", "2"], ["Completed", "6"], ["Canceled", "1"], ["Carried over", "3"], ["Completion", "67%"]] as const) {
      expect(statValue(totals, label)).toBe(value);
    }
    const throughput = screen.getByRole("region", { name: "Decision throughput" });
    expect(statValue(throughput, "Median lead time")).toBe("4.5 days");
    expect(statValue(throughput, "Tied to a decision")).toBe("83%");
    const delivered = within(throughput).getByRole("link", { name: /Use Postgres for search\?/ });
    expect(delivered.getAttribute("href")).toBe(`/workspace/${workspaceId}/decisions/d1`);
    expect(delivered.textContent).toContain("Decision 12");
  });

  it("switches the burn-up chart to a table with the same numbers", () => {
    render(<CycleReportView workspaceId={workspaceId} report={report()} />);
    expect(screen.getByRole("img", { name: burnUpSummary(report().burnUp) })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Table" }));
    const rows = within(screen.getByRole("region", { name: "Burn-up by day" })).getAllByRole("row");
    expect(rows).toHaveLength(4);
    expect(rows[2]!.textContent).toBe("5 Jan932");
  });

  it("says when there is not enough data, and lists people with No one", () => {
    render(<CycleReportView workspaceId={workspaceId} report={report({ notEnoughData: true, throughput: { ...report().throughput, medianLeadDays: null, deliveredDecisions: [] } })} />);
    expect(screen.getByText("Not enough data yet. Check back after a few days of the cycle.")).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("No decision was delivered in this cycle yet.")).toBeTruthy();
    const rows = within(screen.getByRole("region", { name: "Tasks per person" })).getAllByRole("row");
    expect(rows.map((row) => row.textContent)).toEqual(["PersonAssignedCompleted", "ALAda Lovelace54", "No one42"]);
  });
});

describe("TrendChart and formatting", () => {
  afterEach(cleanup);

  it("shows decisions delivered and tasks completed with a table alternative", () => {
    const points = [
      { number: 5, startsAt: new Date("2026-12-07T00:00:00Z"), endsAt: new Date("2026-12-21T00:00:00Z"), decisionsDelivered: 1, tasksCompleted: 9 },
      { number: 6, startsAt: new Date("2026-12-21T00:00:00Z"), endsAt: new Date("2027-01-04T00:00:00Z"), decisionsDelivered: 3, tasksCompleted: 12 },
    ];
    render(<TrendChart points={points} timeZone="UTC" />);
    expect(screen.getByRole("img", { name: trendSummary(points) })).toBeTruthy();
    expect(trendSummary(points)).toBe("Last 2 completed cycles: 4 decisions delivered and 21 tasks completed in total.");
    fireEvent.click(screen.getByRole("button", { name: "Table" }));
    const rows = within(screen.getByRole("region", { name: "Trend of completed cycles" })).getAllByRole("row");
    expect(rows[2]!.textContent).toBe("Cycle 6 · 21 Dec 2026 to 3 Jan 2027312");
  });

  it("writes dates, days left and lead times", () => {
    const now = new Date("2027-01-10T00:00:00Z");
    expect(cycleDates(new Date("2027-01-04T23:00:00Z"), new Date("2027-01-18T23:00:00Z"), "Africa/Lagos", now)).toBe("5 to 18 Jan");
    expect(cycleDates(new Date("2027-01-25T00:00:00Z"), new Date("2027-02-08T00:00:00Z"), "UTC", now)).toBe("25 Jan to 7 Feb");
    expect(cycleDates(new Date("2026-12-28T00:00:00Z"), new Date("2027-01-11T00:00:00Z"), "UTC", now)).toBe("28 Dec 2026 to 10 Jan 2027");
    expect(daysLeftLabel(6)).toBe("6 days left");
    expect(daysLeftLabel(1)).toBe("Last day");
    expect(leadLabel(null)).toBe("Not enough data");
    expect(leadLabel(1)).toBe("1 day");
  });
});
