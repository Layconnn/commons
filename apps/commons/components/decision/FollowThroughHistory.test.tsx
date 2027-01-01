import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  userId: "owner",
  role: "MEMBER" as "OWNER" | "ADMIN" | "MEMBER",
  history: { revisits: [] as unknown[], outcomes: [] as unknown[] },
  recordRevisit: vi.fn(),
  recordOutcome: vi.fn(),
}));

const mutation = (fn: ReturnType<typeof vi.fn>) => ({ mutateAsync: fn, isPending: false, error: null });
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: mocks.userId } }) }));
// Roles as the default policy gives them (H7); the policy has its own tests in components/permissions.
vi.mock("@/hooks/useCapabilities", () => ({ useCapabilities: () => ({ can: () => mocks.role !== "MEMBER", denies: () => false }) }));
vi.mock("@/hooks/useWorkspace", () => ({ useWorkspaceDetail: () => ({ data: { viewerRole: mocks.role }, error: null }) }));
vi.mock("@/hooks/useFollowThrough", () => ({
  useFollowThroughHistory: () => ({ data: mocks.history, error: null, isLoading: false, isFetching: false, refetch: vi.fn() }),
  useFollowThroughActions: () => ({ recordRevisit: mutation(mocks.recordRevisit), recordOutcome: mutation(mocks.recordOutcome) }),
}));
vi.mock("./SupersedeDecisionDialog", () => ({ SupersedeDecisionDialog: () => <div role="dialog" aria-label="Supersede decision" /> }));

import { FailedAssumptionWarning, FollowThroughHistory } from "./FollowThroughHistory";
import { RevisitDialog, type FollowThroughDecision } from "./RevisitDialog";

const ws = "c000000000000000000000001", id = "c000000000000000000000002";
const record = (overrides: Partial<FollowThroughDecision> = {}): FollowThroughDecision => ({
  id, question: "Use PostgreSQL", version: 4, status: "DECIDED", ownerId: "owner", owner: { id: "owner", label: "Olu" },
  revisitAt: "2020-01-01T00:00:00.000Z", outcomeReviewAt: "2099-01-01T00:00:00.000Z",
  assumptions: [
    { id: "a1", text: "Traffic stays under 1,000 writes a second", state: "HOLDING", note: null },
    { id: "a2", text: "The team knows SQL", state: "HOLDING", note: null },
  ],
  ...overrides,
});

describe("a reason linked to a public premise", () => {
  afterEach(cleanup);
  const premise = { number: 60, statement: "Node 20 gets security fixes", answer: "NO_LONGER" as const, changedOn: new Date("2026-04-30T00:00:00Z"), sourceUrl: "https://nodejs.org/", sourceName: "Node.js" };
  const linked = { id: "a3", text: "Node 20 is supported", state: "FAILED" as const, note: null, premise };

  it("is not warned about twice, nor once someone relied on it anyway", () => {
    const warn = (extra: object, notices: { premise: { number: number } }[] = []) => render(<FailedAssumptionWarning record={{ status: "DECIDED", assumptions: [{ ...linked, ...extra }], premiseNotices: notices }} />).container.textContent;
    expect(warn({})).toContain("An assumption failed");
    expect(warn({}, [{ premise: { number: 60 } }])).toBe("");
    expect(warn({ acknowledgedAt: new Date() })).toBe("");
  });

  it("cannot be marked by hand in a revisit", async () => {
    mocks.recordRevisit.mockReset().mockResolvedValue({});
    render(<RevisitDialog workspaceId={ws} decision={record({ assumptions: [linked, { id: "a1", text: "Ours", state: "HOLDING", note: null }] })} canSupersede={false} onClose={vi.fn()} onSupersede={vi.fn()} />);
    expect(screen.getAllByRole("radio", { name: "Holds" })).toHaveLength(1);
    expect(screen.getByText(/P-0060 · No longer true since 30 April 2026/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Record revisit" }));
    await waitFor(() => expect(mocks.recordRevisit).toHaveBeenCalled());
    expect(mocks.recordRevisit.mock.lastCall![0].assumptions[0]).toEqual({ id: "a3", state: "FAILED", note: null });
  });
});

describe("FollowThroughHistory", () => {
  beforeEach(() => {
    mocks.userId = "owner"; mocks.role = "MEMBER";
    mocks.history = { revisits: [], outcomes: [] };
    mocks.recordRevisit.mockReset().mockResolvedValue({});
    mocks.recordOutcome.mockReset().mockResolvedValue({});
  });
  afterEach(() => cleanup());

  it("shows the owner what is due and the actions, in words", () => {
    render(<FollowThroughHistory workspaceId={ws} decisionId={id} record={record()} />);
    expect(screen.getByRole("heading", { name: "Follow-through" })).toBeTruthy();
    expect(screen.getByText(/Revisit overdue since Jan 1, 2020/)).toBeTruthy();
    expect(screen.getByText(/Outcome review on Jan 1, 2099/)).toBeTruthy();
    expect(screen.getByText(/Olu owns this decision/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Revisit" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Review outcome" })).toBeTruthy();
  });

  it("gives other members no actions, and hides when nothing is planned or recorded", () => {
    mocks.userId = "someone";
    const { container } = render(<FollowThroughHistory workspaceId={ws} decisionId={id} record={record()} />);
    expect(screen.queryByRole("button", { name: "Revisit" })).toBeNull();
    cleanup();
    render(<FollowThroughHistory workspaceId={ws} decisionId={id} record={record({ revisitAt: null, outcomeReviewAt: null })} />);
    expect(screen.queryByRole("heading", { name: "Follow-through" })).toBeNull();
    expect(container.textContent).toBe("");
  });

  it("lets a manager who does not own it record, but not on a proposal's outcome", () => {
    mocks.userId = "admin"; mocks.role = "ADMIN";
    render(<FollowThroughHistory workspaceId={ws} decisionId={id} record={record({ status: "PROPOSED" })} />);
    expect(screen.getByRole("button", { name: "Revisit" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Review outcome" })).toBeNull();
  });

  it("lists the latest outcome and every earlier revisit and review, newest first", () => {
    mocks.history = {
      revisits: [{ id: "r1", actorLabel: "Olu", choice: "KEEP_NEXT", dueAt: "2026-06-01T00:00:00.000Z", nextAt: "2026-12-01T00:00:00.000Z", createdAt: "2026-06-02T10:00:00.000Z",
        assumptions: [{ id: "a1", text: "Traffic stays low", state: "FAILED", note: "We doubled" }] }],
      outcomes: [
        { id: "o2", actorLabel: "Ada", result: "WORKED", learning: "Fewer incidents", nextStep: "KEEP", nextAt: null, createdAt: "2026-09-01T10:00:00.000Z" },
        { id: "o1", actorLabel: "Olu", result: "TOO_EARLY", learning: "Too soon", nextStep: "KEEP", nextAt: "2026-09-01T00:00:00.000Z", createdAt: "2026-05-01T10:00:00.000Z" },
      ],
    };
    render(<FollowThroughHistory workspaceId={ws} decisionId={id} record={record()} />);
    const latest = screen.getByRole("article", { name: "Latest outcome" });
    expect(within(latest).getByText("Worked")).toBeTruthy();
    expect(within(latest).getByText("Fewer incidents")).toBeTruthy();
    const items = within(screen.getByRole("list", { name: "Follow-through history" })).getAllByRole("listitem", { hidden: false }).filter((item) => item.parentElement?.getAttribute("aria-label") === "Follow-through history");
    expect(items.map((item) => item.querySelector("h3")?.textContent)).toEqual([
      "Outcome reviewed Worked",
      "Revisited · Kept, next revisit planned for Dec 1, 2026",
      "Outcome reviewed Too early to tell",
    ]);
    expect(screen.getByText(/Failed:/)).toBeTruthy();
  });

  it("records a revisit with each assumption marked and the next date", async () => {
    render(<FollowThroughHistory workspaceId={ws} decisionId={id} record={record()} />);
    fireEvent.click(screen.getByRole("button", { name: "Revisit" }));
    const dialog = screen.getByRole("dialog", { name: "Revisit this decision" });
    const first = within(dialog).getByRole("group", { name: /Traffic stays under/ });
    fireEvent.click(within(first).getByRole("radio", { name: "Failed" }));
    fireEvent.change(within(dialog).getAllByLabelText("Note (optional)")[0]!, { target: { value: "  We doubled  " } });
    fireEvent.click(within(dialog).getByRole("button", { name: "6 months" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Record revisit" }));
    await waitFor(() => expect(mocks.recordRevisit).toHaveBeenCalledTimes(1));
    const input = mocks.recordRevisit.mock.calls[0]![0];
    expect(input).toMatchObject({
      workspaceId: ws, decisionId: id, expectedVersion: 4, choice: "KEEP_NEXT",
      assumptions: [{ id: "a1", state: "FAILED", note: "We doubled" }, { id: "a2", state: "HOLDING", note: null }],
    });
    expect(input.nextAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Revisit this decision" })).toBeNull());
  });

  it("offers Supersede only on a finalized decision and opens the replacement for a manager", async () => {
    mocks.role = "OWNER";
    render(<FollowThroughHistory workspaceId={ws} decisionId={id} record={record()} />);
    fireEvent.click(screen.getByRole("button", { name: "Revisit" }));
    fireEvent.click(screen.getByRole("radio", { name: /^Supersede/ }));
    fireEvent.click(screen.getByRole("button", { name: "Record revisit" }));
    await waitFor(() => expect(mocks.recordRevisit).toHaveBeenCalledWith(expect.objectContaining({ choice: "SUPERSEDE" })));
    expect(mocks.recordRevisit.mock.calls[0]![0].nextAt).toBeUndefined();
    expect(await screen.findByRole("dialog", { name: "Supersede decision" })).toBeTruthy();
    cleanup();
    render(<FollowThroughHistory workspaceId={ws} decisionId={id} record={record({ status: "PROPOSED" })} />);
    fireEvent.click(screen.getByRole("button", { name: "Revisit" }));
    expect(screen.queryByRole("radio", { name: /^Supersede/ })).toBeNull();
  });

  it("needs a result, and a new date for Too early to tell", async () => {
    render(<FollowThroughHistory workspaceId={ws} decisionId={id} record={record()} />);
    fireEvent.click(screen.getByRole("button", { name: "Review outcome" }));
    const dialog = screen.getByRole("dialog", { name: "How did it go?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Record outcome" }));
    expect(within(dialog).getByRole("alert").textContent).toBe("Choose how it went.");
    expect(mocks.recordOutcome).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("radio", { name: /Too early to tell/ }));
    expect(within(dialog).getByLabelText("Next outcome review on")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/What did the team learn/), { target: { value: "Usage is still ramping" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Record outcome" }));
    await waitFor(() => expect(mocks.recordOutcome).toHaveBeenCalledTimes(1));
    expect(mocks.recordOutcome.mock.calls[0]![0]).toMatchObject({ result: "TOO_EARLY", nextStep: "KEEP", learning: "Usage is still ramping", expectedVersion: 4 });
    expect(mocks.recordOutcome.mock.calls[0]![0].nextAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("FailedAssumptionWarning", () => {
  afterEach(() => cleanup());

  it("names each failed assumption until the decision is superseded", () => {
    const failed = record({ assumptions: [{ id: "a1", text: "Traffic stays low", state: "FAILED", note: "We doubled" }, { id: "a2", text: "SQL", state: "HOLDING", note: null }] });
    render(<FailedAssumptionWarning record={failed} />);
    expect(screen.getByRole("heading", { name: "An assumption failed" })).toBeTruthy();
    expect(screen.getByText("Traffic stays low")).toBeTruthy();
    expect(screen.queryByText("SQL")).toBeNull();
    cleanup();
    const { container } = render(<FailedAssumptionWarning record={{ ...failed, status: "SUPERSEDED" }} />);
    expect(container.textContent).toBe("");
    cleanup();
    const { container: none } = render(<FailedAssumptionWarning record={record()} />);
    expect(none.textContent).toBe("");
  });
});
