import { ChakraProvider } from "@chakra-ui/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render as renderPlain, screen, within } from "@testing-library/react";
import { uiSystem } from "@/lib/ui-system";

const render = (view: ReactElement) => renderPlain(view, { wrapper: ({ children }) => <ChakraProvider value={uiSystem}>{children}</ChakraProvider> });

const zero = { overdueRevisits: 0, waitingReviews: 0, failedAssumptions: 0, openQuestions: 0, outcomeReviewsDue: 0, noOwner: 0, decidedNoPlan: 0 };

const mocks = vi.hoisted(() => ({
  counts: {} as Record<string, number>,
  home: [] as unknown[],
}));

vi.mock("@/hooks/useWorkspace", () => ({ useWorkspaceDetail: () => ({ data: { name: "Open Atlas" } }) }));
vi.mock("@/hooks/useDecisionInsights", () => ({
  useDecisionHealth: () => {
    const total = Object.values(mocks.counts).reduce((sum, count) => sum + count, 0);
    return { data: { counts: mocks.counts, total, checkedAt: new Date() }, error: null, isLoading: false, isFetching: false, refetch: vi.fn() };
  },
  useHealthForHome: () => ({ data: { workspaces: mocks.home } }),
}));

import { HealthBoard } from "./HealthBoard";
import { HomeHealthCard } from "./HomeHealthCard";

const workspaceId = "c000000000000000000000001";

describe("HealthBoard", () => {
  beforeEach(() => {
    mocks.counts = { ...zero };
    mocks.home = [];
  });
  afterEach(cleanup);

  it("says everything is in order when every count is zero", () => {
    render(<HealthBoard workspaceId={workspaceId} />);
    expect(screen.getByRole("heading", { level: 1, name: "Decision health" })).toBeTruthy();
    expect(screen.getByText("Everything is in order: no overdue revisits, waiting reviews or open questions.")).toBeTruthy();
    expect(screen.getAllByRole("rowheader")).toHaveLength(7);
  });

  it("shows each count opening its filtered list", () => {
    mocks.counts = { ...zero, overdueRevisits: 2, openQuestions: 3, noOwner: 1 };
    render(<HealthBoard workspaceId={workspaceId} />);
    expect(screen.queryByText(/Everything is in order:/)).toBeNull();
    expect(screen.getByText("6 things to look at")).toBeTruthy();
    const overdue = screen.getByRole("row", { name: /Overdue revisits/ });
    expect(within(overdue).getByRole("link", { name: "Overdue revisits" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/decisions?health=overdue-revisit`);
    expect(within(overdue).getByText("2")).toBeTruthy();
    expect(within(overdue).getByText("Needs attention")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open questions" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/discussions`);
    expect(screen.getByRole("link", { name: "No owner" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/decisions?health=no-owner`);
    expect(within(screen.getByRole("row", { name: /Waiting on review/ })).getByText("In order")).toBeTruthy();
  });
});

describe("HomeHealthCard", () => {
  afterEach(cleanup);

  it("shows nothing when no workspace has anything to look at", () => {
    mocks.home = [];
    const { container } = render(<HomeHealthCard />);
    expect(container.innerHTML).toBe("");
  });

  it("shows a card per workspace with only its non-zero counts", () => {
    mocks.home = [{ id: workspaceId, name: "Open Atlas", total: 3, counts: { ...zero, overdueRevisits: 1, outcomeReviewsDue: 2 } }];
    render(<HomeHealthCard />);
    const card = screen.getByRole("article", { name: "Open Atlas" });
    expect(within(card).getByRole("link", { name: "1 overdue revisit" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/decisions?health=overdue-revisit`);
    expect(within(card).getByRole("link", { name: "2 outcome reviews due" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/decisions?health=outcome-due`);
    expect(within(card).queryByText(/no owner/)).toBeNull();
    expect(within(card).getByRole("link", { name: "Open decision health for Open Atlas" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/decisions/health`);
  });
});
