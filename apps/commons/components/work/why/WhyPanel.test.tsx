import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WhyChain } from "@repo/validators/why";

const mocks = vi.hoisted(() => ({
  data: undefined as unknown,
  error: null as unknown,
  isPending: false,
  update: vi.fn(),
  invalidate: vi.fn(),
  picker: vi.fn(),
}));

vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({
      why: { forTask: { invalidate: mocks.invalidate } },
      task: { get: { invalidate: mocks.invalidate }, history: { invalidate: mocks.invalidate } },
    }),
    why: { forTask: { useQuery: () => ({ data: mocks.data, error: mocks.error, isPending: mocks.isPending, isFetching: false, refetch: vi.fn() }) } },
    task: { update: { useMutation: () => ({ mutateAsync: mocks.update, isPending: false }) } },
  },
}));
// The decision picker belongs to the tasks row; here it offers one decision.
vi.mock("@/components/work/tasks/DecisionPicker", () => ({
  DecisionPicker: ({ onChange, label }: { onChange: (id: string | null) => void; label?: string }) => {
    mocks.picker(label);
    return <button type="button" onClick={() => onChange("cdec7")}>Pick decision 7</button>;
  },
}));

import { WhyPanel } from "./WhyPanel";

// The Why panel (work FRD, F3.2, FR-56): the decision a task serves with its
// current data, where it came from (generic when private), the task's own
// source, and "Choose decision" without one.

const delivery = { total: 5, done: 2, canceled: 0, byStatus: { BACKLOG: 0, TODO: 2, IN_PROGRESS: 1, IN_REVIEW: 0, DONE: 2, CANCELED: 0 }, delivered: false, deliveredAt: null };

function chain(overrides: Partial<WhyChain> = {}): WhyChain {
  return {
    task: { id: "ctask1", workspaceId: "cws1", key: "COM-42", title: "Add search index", status: "IN_PROGRESS", assignee: null },
    decision: {
      id: "cdec7", number: 7, question: "Use Postgres for search", status: "DECIDED", outcome: "Postgres full-text search.",
      owner: { id: "u1", label: "Ada Lovelace", avatarKey: null, member: true }, decidedAt: new Date("2026-12-01T12:00:00Z"),
      excerpt: "One database is cheaper to run.", delivery,
    },
    decisionSource: { kind: "discussion", title: "Search options", href: "/workspace/cws1/discussions/cdisc1", readable: true },
    taskSource: { kind: "FOLLOW_UP", quote: "Add the search index", decisionId: "cdec7" },
    ...overrides,
  };
}

beforeEach(() => {
  mocks.data = chain();
  mocks.error = null;
  mocks.isPending = false;
  mocks.update.mockReset().mockResolvedValue({});
  mocks.invalidate.mockReset();
});
afterEach(cleanup);

describe("WhyPanel", () => {
  it("shows the decision with its status, outcome, owner, date, excerpt, delivery and source", () => {
    render(<WhyPanel workspaceId="cws1" taskId="ctask1" />);
    const panel = screen.getByRole("region", { name: "Why is this here?" });
    expect(within(panel).getByRole("heading", { level: 3, name: /Decision 7, Decided: Use Postgres for search/ })).toBeTruthy();
    expect(within(panel).getByRole("link", { name: /Use Postgres for search/ }).getAttribute("href")).toBe("/workspace/cws1/decisions/cdec7");
    expect(within(panel).getByText("Postgres full-text search.")).toBeTruthy();
    expect(within(panel).getByText("One database is cheaper to run.")).toBeTruthy();
    expect(within(panel).getByText("Ada Lovelace")).toBeTruthy();
    expect(within(panel).getByText("Dec 1, 2026")).toBeTruthy();
    expect(within(panel).getByText("2 of 5 tasks done")).toBeTruthy();
    expect(within(panel).getByRole("link", { name: "Search options" }).getAttribute("href")).toBe("/workspace/cws1/discussions/cdisc1");
    expect(within(panel).getByText("This task came from")).toBeTruthy();
    expect(within(panel).getByText("Add the search index")).toBeTruthy();
  });

  it("shows a private source by its generic title, without a link, and a former owner as such", () => {
    mocks.data = chain({
      decisionSource: { kind: "message", title: "A private conversation", href: null, readable: false },
      decision: { ...chain().decision!, owner: { id: "u2", label: "Sam Okoro", avatarKey: null, member: false }, status: "PROPOSED", outcome: null, decidedAt: null },
    });
    render(<WhyPanel workspaceId="cws1" taskId="ctask1" />);
    expect(screen.getByText("A private conversation")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "A private conversation" })).toBeNull();
    expect(screen.getByText("Sam Okoro (former member)")).toBeTruthy();
    expect(screen.getByText("Proposal")).toBeTruthy();
    expect(screen.getByText("Not yet")).toBeTruthy();
  });

  it("says Delivered once every task is done", () => {
    mocks.data = chain({ decision: { ...chain().decision!, delivery: { ...delivery, total: 2, done: 2, delivered: true, deliveredAt: new Date() } } });
    render(<WhyPanel workspaceId="cws1" taskId="ctask1" />);
    expect(screen.getByText("Delivered")).toBeTruthy();
  });

  it("asks which decision a task serves and links the chosen one", async () => {
    mocks.data = chain({ decision: null, decisionSource: null, taskSource: null });
    render(<WhyPanel workspaceId="cws1" taskId="ctask1" />);
    expect(screen.getByText("This task doesn't say which decision it serves. Choose one.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Choose decision" }));
    expect(mocks.picker).toHaveBeenCalledWith("Which decision does this serve?");
    await userEvent.click(screen.getByRole("button", { name: "Pick decision 7" }));
    expect(mocks.update).toHaveBeenCalledWith({ workspaceId: "cws1", taskId: "ctask1", decisionId: "cdec7" });
    expect(screen.getByRole("button", { name: "Choose decision" })).toBeTruthy();
  });

  it("shows the server's refusal when linking fails", async () => {
    mocks.data = chain({ decision: null, decisionSource: null, taskSource: null });
    mocks.update.mockRejectedValue(new Error("Decision not found."));
    render(<WhyPanel workspaceId="cws1" taskId="ctask1" />);
    await userEvent.click(screen.getByRole("button", { name: "Choose decision" }));
    await userEvent.click(screen.getByRole("button", { name: "Pick decision 7" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Decision not found.");
  });

  it("renders nothing until the service exists or when the task is gone", () => {
    mocks.data = undefined;
    mocks.error = { data: { code: "SERVICE_UNAVAILABLE" } };
    const { container } = render(<WhyPanel workspaceId="cws1" taskId="ctask1" />);
    expect(container.innerHTML).toBe("");
  });
});
