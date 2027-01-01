import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import type { CheckVerdictView, DecisionChecksView } from "@repo/validators/intelligence";

const mocks = vi.hoisted(() => ({
  view: null as unknown,
  error: null as null | { data: { code: string } },
  role: "MEMBER" as "MEMBER" | "ADMIN" | "OWNER",
  createdById: "user-1",
  checkAgain: vi.fn(),
  dismiss: vi.fn(),
  link: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "user-1" } }) }));
vi.mock("@/hooks/useWorkspace", () => ({ useWorkspaceDetail: () => ({ data: { viewerRole: mocks.role } }) }));
vi.mock("@/hooks/useDecision", () => ({ useDecisionDetail: () => ({ data: { createdById: mocks.createdById, ownerId: null } }) }));
vi.mock("@/hooks/useDecisionLinks", () => ({ useLinkActions: () => ({ add: { mutateAsync: mocks.link, isPending: false, error: null, reset: vi.fn() } }) }));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({ decisionCheck: { list: { setData: vi.fn() } } }),
    decisionCheck: {
      list: { useQuery: () => ({ data: mocks.view, error: mocks.error, isFetching: false, refetch: vi.fn() }) },
      checkDecision: { useMutation: () => ({ mutate: mocks.checkAgain, reset: vi.fn(), isPending: false, error: null }) },
      dismiss: { useMutation: () => ({ mutate: mocks.dismiss, reset: vi.fn(), isPending: false, error: null }) },
    },
  },
}));

import { checkSummary, DecisionChecks } from "./DecisionChecks";

const ws = "c000000000000000000000001";
const here = "c000000000000000000000002";
const other = "c000000000000000000000003";

const verdict = (overrides: Partial<CheckVerdictView> = {}): CheckVerdictView => ({
  id: "check-1",
  candidate: { id: other, number: 7, question: "Use Elasticsearch for search", status: "DECIDED", decidedAt: "2026-12-03T10:00:00.000Z", href: `/workspace/${ws}/decisions/${other}`, owner: "Ada", dissentCount: 0, outcome: "Run Elasticsearch" },
  verdict: "CONTRADICTS", reason: "This decision uses PostgreSQL; Decision 7 chose Elasticsearch.", cites: [1, 2], acknowledged: false, dismissed: false,
  ...overrides,
});
const view = (overrides: Partial<DecisionChecksView> = {}): DecisionChecksView => ({
  checkedAt: "2027-01-02T09:00:00.000Z", checkedVersion: 1, currentVersion: 1, candidates: 3, verdicts: [verdict()], dismissed: 0,
  similar: [{ id: other, number: 7, question: "Use Elasticsearch for search", status: "DECIDED", decidedAt: "2026-12-03T10:00:00.000Z", href: `/workspace/${ws}/decisions/${other}` }],
  aiReady: true, ...overrides,
});

describe("DecisionChecks (H6 FR-40, FR-42)", () => {
  beforeEach(() => {
    mocks.view = view(); mocks.error = null; mocks.role = "MEMBER"; mocks.createdById = "user-1";
    mocks.checkAgain.mockReset(); mocks.dismiss.mockReset(); mocks.link.mockReset().mockResolvedValue({});
  });
  afterEach(() => cleanup());

  it("words the check's state", () => {
    expect(checkSummary(view({ checkedAt: null, checkedVersion: null })).text).toBe("Not checked");
    expect(checkSummary(view({ currentVersion: 2 }))).toEqual({ text: "Checked before the last edit", stale: true, checked: true });
    expect(checkSummary(view({ candidates: 1 })).text).toBe("Checked against 1 decision · 2 Jan");
  });

  it("shows each verdict with the other decision, the reason and its citations, under the checks section", () => {
    const { container } = render(<DecisionChecks workspaceId={ws} decisionId={here} />);
    expect(container.querySelector("section#checks")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Checks" })).toBeTruthy();
    expect(screen.getByTestId("checks-summary").textContent).toBe("Checked against 3 decisions · 2 Jan");
    const results = screen.getByRole("list", { name: "Check results" });
    expect(within(results).getByText("Possible contradiction")).toBeTruthy();
    expect(within(results).getByText(/Decision 7 chose Elasticsearch/)).toBeTruthy();
    expect(within(results).getByRole("link", { name: "Decision 7: Use Elasticsearch for search (opens in a new tab)" }).getAttribute("target")).toBe("_blank");
    expect(within(results).getByRole("link", { name: "Source 1: This decision" })).toBeTruthy();
    expect(within(results).getByRole("link", { name: "Source 2: Decision 7: Use Elasticsearch for search" })).toBeTruthy();
    // Checked at the current version: nothing to check again.
    expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
  });

  it("lets a steward dismiss and link, and hides dismissed verdicts behind a count", () => {
    render(<DecisionChecks workspaceId={ws} decisionId={here} />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss the check against Use Elasticsearch for search" }));
    expect(mocks.dismiss).toHaveBeenCalledWith({ workspaceId: ws, checkId: "check-1" });
    fireEvent.click(screen.getByRole("button", { name: "Link to Use Elasticsearch for search" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Link type" }), { target: { value: "RELATES_TO" } });
    fireEvent.click(screen.getByRole("button", { name: "Add link" }));
    expect(mocks.link).toHaveBeenCalledWith({ workspaceId: ws, fromId: here, toId: other, type: "RELATES_TO" });

    cleanup();
    mocks.view = view({ verdicts: [verdict({ dismissed: true })], dismissed: 1 });
    render(<DecisionChecks workspaceId={ws} decisionId={here} />);
    expect(screen.queryByText("Possible contradiction")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "1 dismissed" }));
    expect(screen.getByText("Possible contradiction")).toBeTruthy();
    expect(screen.getByText("Dismissed")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Dismiss the check/ })).toBeNull();
  });

  it("offers Check again when not checked or checked before the last edit", () => {
    mocks.view = view({ currentVersion: 2 });
    render(<DecisionChecks workspaceId={ws} decisionId={here} />);
    expect(screen.getByTestId("checks-summary").textContent).toBe("Checked before the last edit");
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(mocks.checkAgain).toHaveBeenCalledWith({ workspaceId: ws, decisionId: here });

    cleanup();
    mocks.view = view({ checkedAt: null, checkedVersion: null, candidates: 0, verdicts: [] });
    render(<DecisionChecks workspaceId={ws} decisionId={here} />);
    expect(screen.getByTestId("checks-summary").textContent).toBe("Not checked");
    expect(screen.getByRole("button", { name: "Check again" })).toBeTruthy();
    expect(screen.getByRole("list", { name: "Similar decisions" })).toBeTruthy();
  });

  it("gives members who can't edit the decision no actions", () => {
    mocks.createdById = "someone-else";
    mocks.view = view({ currentVersion: 2 });
    render(<DecisionChecks workspaceId={ws} decisionId={here} />);
    expect(screen.getByText("Possible contradiction")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Dismiss|Link|Check again/ })).toBeNull();
  });

  it("shows only Similar decisions without AI, and nothing called a contradiction (FR-42)", () => {
    mocks.view = view({ aiReady: false, verdicts: [] });
    render(<DecisionChecks workspaceId={ws} decisionId={here} />);
    expect(screen.getByRole("heading", { name: "Similar decisions" })).toBeTruthy();
    expect(screen.queryByText(/contradiction/i)).toBeNull();
    expect(screen.queryByRole("heading", { name: "Checks" })).toBeNull();

    cleanup();
    mocks.view = view({ aiReady: false, verdicts: [], similar: [] });
    const { container } = render(<DecisionChecks workspaceId={ws} decisionId={here} />);
    expect(container.textContent).toBe("");
  });

  it("stays out of the way until the server has checks", () => {
    mocks.view = undefined; mocks.error = { data: { code: "SERVICE_UNAVAILABLE" } };
    const { container } = render(<DecisionChecks workspaceId={ws} decisionId={here} />);
    expect(container.textContent).toBe("");
  });
});
