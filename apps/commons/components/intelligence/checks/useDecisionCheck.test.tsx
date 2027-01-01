import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEffect } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import type { CheckDraftResult, CheckVerdictView } from "@repo/validators/intelligence";

const mocks = vi.hoisted(() => ({
  state: "ready" as string,
  similar: vi.fn(),
  list: vi.fn(),
  getById: vi.fn(),
  checkDraft: vi.fn(),
}));

vi.mock("@/components/intelligence/useAiState", () => ({ useAiState: () => ({ data: { state: mocks.state } }) }));
vi.mock("@/components/decision/SupersedeDecisionDialog", () => ({
  SupersedeDecisionDialog: ({ oldDecision, initialReplacementId }: { oldDecision: { id: string }; initialReplacementId?: string }) => <div role="dialog" aria-label="Supersede decision" data-old={oldDecision.id} data-replacement={initialReplacementId} />,
}));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({
      decisionCheck: { similar: { fetch: mocks.similar }, list: { fetch: mocks.list } },
      decision: { getById: { fetch: mocks.getById } },
    }),
    decisionCheck: { checkDraft: { useMutation: () => ({ mutateAsync: mocks.checkDraft }) } },
  },
}));

import { CHECKING_STATUS, useDecisionCheck, type DecisionCheckDraft } from "./useDecisionCheck";

const ws = "c000000000000000000000001";
const saved = "c000000000000000000000002";
const other = "c000000000000000000000003";
const draft: DecisionCheckDraft = { question: "Use Postgres for search?", outcome: "Use PostgreSQL full-text search", type: "GENERAL" };

const verdict = (overrides: Partial<CheckVerdictView> = {}): CheckVerdictView => ({
  id: null,
  candidate: { id: other, number: 7, question: "Use Elasticsearch for search", status: "DECIDED", decidedAt: "2026-12-03T10:00:00.000Z", href: `/workspace/${ws}/decisions/${other}`, owner: "Ada", dissentCount: 1, outcome: "Run Elasticsearch" },
  verdict: "CONTRADICTS", reason: "This proposal uses PostgreSQL; Decision 7 chose Elasticsearch.", cites: [1, 2], acknowledged: false, dismissed: false,
  ...overrides,
});
const result = (verdicts: CheckVerdictView[]): CheckDraftResult => ({
  checkId: "ticket-1", verdicts, candidates: 3,
  sources: [{ n: 2, type: "decision", title: "Decision 7: Use Elasticsearch for search", place: "General · Decided", date: "2026-12-03", href: `/workspace/${ws}/decisions/${other}`, author: "Ada" }],
});

const handle: { current: ReturnType<typeof useDecisionCheck> | null } = { current: null };
function Harness({ mode }: { mode: "propose" | "finalize" }) {
  const check = useDecisionCheck({ workspaceId: ws, mode });
  useEffect(() => { handle.current = check; });
  return <div><p data-testid="status">{check.status ?? ""}</p>{check.dialog}</div>;
}
const latest = { run: (draft: DecisionCheckDraft, submit: (check?: unknown) => unknown) => handle.current!.run(draft, submit) };

describe("useDecisionCheck (H6 FR-37, FR-39, FR-42)", () => {
  beforeEach(() => {
    mocks.state = "ready";
    mocks.similar.mockReset().mockResolvedValue([{ id: other }]);
    mocks.list.mockReset();
    mocks.getById.mockReset();
    mocks.checkDraft.mockReset();
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it("submits without a check when AI isn't ready (FR-42)", async () => {
    mocks.state = "off";
    render(<Harness mode="propose" />);
    const submit = vi.fn();
    await act(() => latest.run(draft, submit));
    expect(submit).toHaveBeenCalledWith(undefined);
    expect(mocks.similar).not.toHaveBeenCalled();
    expect(mocks.checkDraft).not.toHaveBeenCalled();
  });

  it("submits without a check when nothing similar exists", async () => {
    mocks.similar.mockResolvedValue([]);
    render(<Harness mode="propose" />);
    const submit = vi.fn();
    await act(() => latest.run(draft, submit));
    expect(mocks.similar).toHaveBeenCalledWith({ workspaceId: ws, question: draft.question, outcome: draft.outcome });
    expect(mocks.checkDraft).not.toHaveBeenCalled();
    expect(submit).toHaveBeenCalledWith(undefined);
  });

  it("passes the check without a dialog when only related decisions come back", async () => {
    mocks.checkDraft.mockResolvedValue(result([verdict({ verdict: "RELATED" })]));
    render(<Harness mode="propose" />);
    const submit = vi.fn();
    await act(() => latest.run(draft, submit));
    expect(mocks.checkDraft).toHaveBeenCalledWith({ workspaceId: ws, question: draft.question, outcome: draft.outcome, type: "GENERAL" });
    expect(submit).toHaveBeenCalledWith({ checkId: "ticket-1", choice: "anyway" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the status while checking and saves unchecked after 8 seconds", async () => {
    vi.useFakeTimers();
    mocks.checkDraft.mockReturnValue(new Promise(() => undefined));
    render(<Harness mode="propose" />);
    const submit = vi.fn();
    let done: Promise<void> = Promise.resolve();
    await act(async () => { done = latest.run(draft, submit); await vi.advanceTimersByTimeAsync(10); });
    expect(screen.getByTestId("status").textContent).toBe(CHECKING_STATUS);
    expect(submit).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(8_000); await done; });
    expect(submit).toHaveBeenCalledWith(undefined);
    expect(screen.getByTestId("status").textContent).toBe("");
  });

  it("opens the dialog for a contradiction and links on request", async () => {
    mocks.checkDraft.mockResolvedValue(result([verdict(), verdict({ verdict: "RELATED", candidate: { ...verdict().candidate, id: "c000000000000000000000009", number: 9 } })]));
    render(<Harness mode="propose" />);
    const submit = vi.fn();
    let done: Promise<void> = Promise.resolve();
    await act(async () => { done = latest.run(draft, submit); });
    const dialog = await screen.findByRole("dialog", { name: "This may contradict Decision 7" });
    expect(dialog.textContent).toContain("Possible contradiction");
    expect(dialog.textContent).toContain("Decided 3 Dec by Ada · 1 dissent");
    expect(dialog.textContent).toContain("This proposal: Use PostgreSQL full-text search");
    expect(dialog.textContent).toContain("Decision 7: Run Elasticsearch");
    expect(screen.getByRole("link", { name: "Source 2: Decision 7: Use Elasticsearch for search" }).getAttribute("href")).toBe(`/workspace/${ws}/decisions/${other}`);
    // Related verdicts don't interrupt, and replacing is for finalize only.
    expect(dialog.textContent).not.toContain("Decision 9");
    expect(screen.queryByRole("button", { name: /replacement/ })).toBeNull();
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Link as conflicts with and propose" }));
    await act(() => done);
    expect(submit).toHaveBeenCalledWith({ checkId: "ticket-1", choice: "link" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("saves nothing on Cancel and records Propose anyway", async () => {
    mocks.checkDraft.mockResolvedValue(result([verdict({ verdict: "DUPLICATE" })]));
    render(<Harness mode="propose" />);
    const cancelled = vi.fn();
    let done: Promise<void> = Promise.resolve();
    await act(async () => { done = latest.run(draft, cancelled); });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await act(() => done);
    expect(cancelled).not.toHaveBeenCalled();

    const anyway = vi.fn();
    await act(async () => { done = latest.run(draft, anyway); });
    expect(screen.getByRole("dialog", { name: "This may duplicate Decision 7" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Propose anyway" }));
    await act(() => done);
    expect(anyway).toHaveBeenCalledWith({ checkId: "ticket-1", choice: "anyway" });
  });

  it("doesn't check a decision again at the version already checked", async () => {
    mocks.list.mockResolvedValue({ checkedVersion: 2, currentVersion: 2 });
    render(<Harness mode="finalize" />);
    const submit = vi.fn();
    await act(() => latest.run({ ...draft, decisionId: saved }, submit));
    expect(mocks.list).toHaveBeenCalledWith({ workspaceId: ws, decisionId: saved });
    expect(mocks.checkDraft).not.toHaveBeenCalled();
    expect(submit).toHaveBeenCalledWith(undefined);
  });

  it("finalizes as a replacement and opens the supersede flow with the decision chosen", async () => {
    mocks.list.mockResolvedValue({ checkedVersion: 1, currentVersion: 2 });
    mocks.checkDraft.mockResolvedValue(result([verdict()]));
    mocks.getById.mockResolvedValue({ id: other, question: "Use Elasticsearch for search", version: 4, status: "DECIDED" });
    render(<Harness mode="finalize" />);
    const submit = vi.fn();
    let done: Promise<void> = Promise.resolve();
    await act(async () => { done = latest.run({ ...draft, decisionId: saved }, submit); });
    expect(mocks.checkDraft).toHaveBeenCalledWith(expect.objectContaining({ decisionId: saved }));
    fireEvent.click(await screen.findByRole("button", { name: "Finalize as a replacement for Decision 7" }));
    await act(() => done);
    expect(submit).toHaveBeenCalledWith({ checkId: "ticket-1", choice: "replace" });
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Supersede decision" }).getAttribute("data-old")).toBe(other));
    expect(screen.getByRole("dialog", { name: "Supersede decision" }).getAttribute("data-replacement")).toBe(saved);
  });
});
