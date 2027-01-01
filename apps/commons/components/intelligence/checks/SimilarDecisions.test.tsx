import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  data: [] as unknown[],
  calls: [] as Array<{ input: unknown; enabled: boolean }>,
}));

vi.mock("@/hooks/useDebounced", () => ({ useDebounced: <T,>(value: T) => value }));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    decisionCheck: {
      similar: {
        useQuery: (input: unknown, options: { enabled: boolean }) => {
          mocks.calls.push({ input, enabled: options.enabled });
          return { data: options.enabled ? mocks.data : undefined };
        },
      },
    },
  },
}));

import { decisionName, SimilarDecisions } from "./SimilarDecisions";

const ws = "c000000000000000000000001";
const editing = "c000000000000000000000002";

describe("SimilarDecisions (H6 FR-36, FR-42)", () => {
  beforeEach(() => {
    mocks.calls = [];
    mocks.data = [
      { id: "c000000000000000000000003", number: 7, question: "Use Elasticsearch for search", status: "DECIDED", decidedAt: "2026-12-03T10:00:00.000Z", href: `/workspace/${ws}/decisions/c000000000000000000000003` },
      { id: "c000000000000000000000004", number: null, question: "Index pages for search", status: "PROPOSED", decidedAt: null, href: `/workspace/${ws}/decisions/c000000000000000000000004` },
    ];
  });
  afterEach(() => cleanup());

  it("names decisions by number when they have one", () => {
    expect(decisionName({ number: 7, question: "Use Elasticsearch" })).toBe("Decision 7: Use Elasticsearch");
    expect(decisionName({ number: null, question: "Use Elasticsearch" })).toBe("Use Elasticsearch");
  });

  it("waits for a question of 12 characters", () => {
    const { container } = render(<SimilarDecisions workspaceId={ws} question="Use search" />);
    expect(container.textContent).toBe("");
    expect(mocks.calls.at(-1)?.enabled).toBe(false);
  });

  it("lists similar decisions with status and decided date, each opening in a new tab", () => {
    render(<SimilarDecisions workspaceId={ws} question="  Use Postgres for search?  " outcome="Full-text search" excludeId={editing} />);
    expect(mocks.calls.at(-1)).toEqual({ input: { workspaceId: ws, question: "Use Postgres for search?", outcome: "Full-text search", excludeId: editing }, enabled: true });
    const list = screen.getByRole("list", { name: "Similar decisions" });
    const first = within(list).getByRole("link", { name: /Decision 7: Use Elasticsearch for search/ });
    expect(first.getAttribute("target")).toBe("_blank");
    expect(first.getAttribute("href")).toBe(`/workspace/${ws}/decisions/c000000000000000000000003`);
    expect(within(list).getAllByText("Decided").length).toBeGreaterThan(0);
    expect(within(list).getByText("Proposal")).toBeTruthy();
    expect(within(list).getByText(/3 Dec 2026/)).toBeTruthy();
  });

  it("shows nothing when none match", () => {
    mocks.data = [];
    const { container } = render(<SimilarDecisions workspaceId={ws} question="Use Postgres for search?" />);
    expect(container.textContent).toBe("");
  });
});
