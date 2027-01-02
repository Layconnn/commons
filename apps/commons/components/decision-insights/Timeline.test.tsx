import { ChakraProvider } from "@chakra-ui/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render as renderPlain, screen, within } from "@testing-library/react";
import { chooseRowAction } from "@/components/ui/rowMenu.testing";
import { uiSystem } from "@/lib/ui-system";

const render = (view: ReactElement) => renderPlain(view, { wrapper: ({ children }) => <ChakraProvider value={uiSystem}>{children}</ChakraProvider> });

const mocks = vi.hoisted(() => ({
  params: "",
  replace: vi.fn(),
  timelineFilters: null as null | Record<string, unknown>,
  items: [] as unknown[],
  hasNextPage: false,
  fetchNextPage: vi.fn(),
  error: null as null | { data: { code: string } },
}));

vi.mock("@/hooks/useTeams", () => ({ useTeams: () => ({ data: [] }), useTeamById: () => null, teamError: () => null }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(mocks.params),
  useRouter: () => ({ replace: mocks.replace }),
  usePathname: () => "/workspace/c000000000000000000000001/decisions/timeline",
}));
// What can be done to a decision from a list has its own test (components/decision/useDecisionRows.test.tsx).
vi.mock("@/components/decision/useDecisionRows", () => ({ useDecisionRows: () => ({ actions: () => [], dialogs: null }) }));
// Saved views have their own tests (components/saved-views).
vi.mock("@/components/saved-views/SaveViewButton", () => ({ SaveViewButton: () => <button type="button">Save view</button> }));
vi.mock("@/components/saved-views/SavedViewNotice", () => ({ SavedViewNotice: () => null }));
vi.mock("@/hooks/useWorkspace", () => ({ useWorkspaceDetail: () => ({ data: { name: "Open Atlas" } }) }));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    workspace: {
      listMembers: {
        useQuery: () => ({
          data: {
            items: [
              { userId: "c000000000000000000000009", user: { name: "Maya Okafor", username: "maya" } },
              { userId: "c000000000000000000000008", user: { name: null, username: "sam" } },
            ],
          },
        }),
      },
    },
  },
}));
// Delivery chips (H5 row 4) have their own tests (components/work/delivery).
vi.mock("@/components/work/delivery/useDelivery", () => ({ useDeliveryChips: () => new Map() }));
vi.mock("@/hooks/useDecisionInsights", () => ({
  useDecisionTimeline: (_workspaceId: string, filters: Record<string, unknown>) => {
    mocks.timelineFilters = filters;
    return {
      data: { pages: [{ items: mocks.items, nextCursor: mocks.hasNextPage ? "next" : null }] },
      error: mocks.error, isLoading: false, isFetching: false, hasNextPage: mocks.hasNextPage,
      isFetchingNextPage: false, isFetchNextPageError: false, fetchNextPage: mocks.fetchNextPage, refetch: vi.fn(),
    };
  },
}));

import { Timeline, eventLabel, groupByMonth, monthLabel, type TimelineItem } from "./Timeline";

const workspaceId = "c000000000000000000000001";

function item(overrides: Record<string, unknown>): TimelineItem {
  return {
    id: "c000000000000000000000002", question: "Use PostgreSQL", type: "ADR", status: "DECIDED",
    confidence: "HIGH", reversibility: "COSTLY", createdAt: new Date("2026-12-01T09:00:00Z"),
    decidedAt: new Date("2026-12-03T10:00:00Z"), supersededAt: null, revisitAt: null,
    at: new Date("2026-12-03T10:00:00Z"), month: "2026-12", owner: { id: "c000000000000000000000009", label: "Maya Okafor" },
    events: [
      { kind: "PROPOSED", at: new Date("2026-12-01T09:00:00Z"), detail: null },
      { kind: "FINALIZED", at: new Date("2026-12-03T10:00:00Z"), detail: null },
      { kind: "REVISITED", at: new Date("2026-12-20T10:00:00Z"), detail: "KEEP_NEXT" },
    ],
    ...overrides,
  } as TimelineItem;
}

describe("timeline helpers", () => {
  it("names months in UTC and groups consecutive items by month", () => {
    expect(monthLabel("2026-12")).toBe("December 2026");
    expect(monthLabel("2027-01")).toBe("January 2027");
    const groups = groupByMonth([item({ id: "a" }), item({ id: "b" }), item({ id: "c", month: "2026-11" })]);
    expect(groups.map((group) => [group.month, group.items.length])).toEqual([["2026-12", 2], ["2026-11", 1]]);
  });

  it("describes each event in words", () => {
    expect(eventLabel({ kind: "SUPERSEDED", detail: null })).toBe("Replaced");
    expect(eventLabel({ kind: "REVISITED", detail: "KEEP_DONE" })).toBe("Revisited: kept, no further revisit");
    expect(eventLabel({ kind: "OUTCOME_REVIEWED", detail: "TOO_EARLY" })).toBe("Outcome reviewed: Too early to tell");
  });
});

describe("Timeline", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    mocks.params = ""; mocks.items = []; mocks.hasNextPage = false; mocks.error = null; mocks.timelineFilters = null;
    mocks.replace.mockReset(); mocks.fetchNextPage.mockReset();
  });
  afterEach(cleanup);

  it("shows month groups with type, status, owner, badges and that month's events", async () => {
    mocks.items = [
      item({}),
      item({ id: "c000000000000000000000003", question: "Adopt RFCs", type: "RFC", status: "PROPOSED", decidedAt: null, owner: null, confidence: null, reversibility: null, month: "2026-11", at: new Date("2026-11-12T10:00:00Z"), events: [] }),
    ];
    render(<Timeline workspaceId={workspaceId} />);
    expect(screen.getByRole("heading", { level: 1, name: "Timeline" })).toBeTruthy();
    const december = screen.getByRole("region", { name: "December 2026 · 1" });
    expect(within(december).getByRole("link", { name: "Use PostgreSQL" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/decisions/c000000000000000000000002`);
    expect(within(december).getByText("High confidence")).toBeTruthy();
    expect(within(december).getByText("Costly to undo")).toBeTruthy();
    expect(within(december).getByText("Maya Okafor")).toBeTruthy();
    expect(within(december).getByText("Dec 3")).toBeTruthy();
    // That month's events are in the details.
    await chooseRowAction("Use PostgreSQL", "View details");
    expect(screen.getByRole("dialog", { name: "Use PostgreSQL" }).textContent).toContain("Revisited: kept, next revisit set Dec 20");
    const november = screen.getByRole("region", { name: "November 2026 · 1" });
    expect(within(november).getByText("Proposal")).toBeTruthy();
    expect(within(november).getByText("No owner")).toBeTruthy();
  });

  it("reads filters from the address and writes changes back to it", () => {
    mocks.params = "type=ADR&owner=none&health=no-owner";
    render(<Timeline workspaceId={workspaceId} />);
    // The timeline offers type, owner, status and confidence; health is the list's.
    expect(mocks.timelineFilters).toEqual({ type: "ADR", owner: "none" });
    expect((screen.getByLabelText("Type") as HTMLSelectElement).value).toBe("ADR");
    fireEvent.change(screen.getByLabelText("Confidence"), { target: { value: "LOW" } });
    expect(mocks.replace).toHaveBeenCalledWith("/workspace/c000000000000000000000001/decisions/timeline?type=ADR&owner=none&confidence=LOW", { scroll: false });
    expect(screen.getByRole("option", { name: "sam" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "No owner" })).toBeTruthy();
  });

  it("says when filters match nothing and clears them", () => {
    mocks.params = "status=SUPERSEDED";
    render(<Timeline workspaceId={workspaceId} />);
    expect(screen.getByText("No decisions match these filters")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Clear filters" })[0]);
    expect(mocks.replace).toHaveBeenCalledWith("/workspace/c000000000000000000000001/decisions/timeline", { scroll: false });
  });

  it("shows the empty state without filters and loads 50 more on request", () => {
    render(<Timeline workspaceId={workspaceId} />);
    expect(screen.getByText("Proposals start from a discussion or a comment.")).toBeTruthy();
    cleanup();
    mocks.items = [item({})]; mocks.hasNextPage = true;
    render(<Timeline workspaceId={workspaceId} />);
    fireEvent.click(screen.getByRole("button", { name: "Load 50 more" }));
    expect(mocks.fetchNextPage).toHaveBeenCalled();
  });
});
