import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import type { BriefResult, CachedBriefView, CatchUpBrief, CatchUpChanges } from "@repo/validators/intelligence";

const mocks = vi.hoisted(() => ({
  aiState: "ready" as string,
  cached: undefined as undefined | CachedBriefView,
  pending: false,
  result: undefined as undefined | BriefResult,
  error: null as null | { message: string },
  mutate: vi.fn(),
  reset: vi.fn(),
  setData: vi.fn(),
  onSuccess: undefined as undefined | ((result: BriefResult) => void),
}));

vi.mock("@/components/intelligence/useAiState", () => ({
  useAiState: () => ({ data: { state: mocks.aiState, terms: "free", workspaceName: "Acme", canManage: false, left: { user: 40, workspace: 200, userLimit: 40, workspaceLimit: 200 } } }),
}));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({ catchUp: { cachedBrief: { setData: mocks.setData } } }),
    catchUp: {
      cachedBrief: { useQuery: (_input: unknown, options: { enabled?: boolean }) => ({ data: options.enabled === false ? undefined : mocks.cached }) },
      brief: {
        useMutation: (options: { onSuccess?: (result: BriefResult) => void }) => {
          mocks.onSuccess = options.onSuccess;
          return { mutate: mocks.mutate, reset: mocks.reset, isPending: mocks.pending, data: mocks.result, error: mocks.error };
        },
      },
    },
  },
}));
// Row 2's shared components, as plain text for these tests.
vi.mock("@/components/intelligence/CitedText", () => ({
  CitedText: ({ value, as: Tag = "p" }: { value: { text: string; cites: number[] }; as?: "p" | "li" | "span" }) => <Tag>{value.text} [{value.cites.join(",")}]</Tag>,
}));
vi.mock("@/components/intelligence/AiLabel", () => ({ AiLabel: ({ text }: { text?: string }) => <p>{text}</p> }));
vi.mock("@/components/intelligence/AiFeedback", () => ({ AiFeedback: () => null }));
vi.mock("@/components/intelligence/SourceList", () => ({ SourceList: ({ sources }: { sources: Array<{ n: number; title: string }> }) => <ol aria-label="Sources">{sources.map((source) => <li key={source.n}>{source.title}</li>)}</ol> }));

import { BriefPanel, BriefSources } from "./BriefPanel";

// The brief (H6 FRD, F3.4, F3.6, FR-21, FR-22, FR-24).
const item = (key: string, eligible = true) => ({ key, section: "channels" as const, kind: "channel.messages", title: `#${key}`, detail: null, href: "/", at: new Date().toISOString(), count: 1, mentions: 0, actor: null, eligible });
const changes = (eligible: number, ineligible = 0): CatchUpChanges => ({
  window: "visit", from: "2027-01-14T09:00:00.000Z", to: "2027-01-14T12:00:00.000Z", capped: false, total: eligible + ineligible,
  sections: [{ key: "channels", title: "Channels", items: [...Array.from({ length: eligible }, (_, index) => item(`e${index}`)), ...Array.from({ length: ineligible }, (_, index) => item(`p${index}`, false))] }],
});
const brief: CatchUpBrief = {
  headline: { text: "Search moves to Postgres.", cites: [1] },
  sections: [{ title: "Decisions", bullets: [{ text: "Sam proposed Postgres for search.", cites: [1, 2] }] }],
  sources: [{ n: 1, type: "decision", title: "Use Postgres", place: "Decisions", date: "2027-01-14", href: "/workspace/w1/decisions/d1", author: "Sam" }],
  changeCount: 23, sourceHash: "h", createdAt: "2027-01-14T11:00:00.000Z", usageId: "7",
};

describe("BriefPanel", () => {
  beforeEach(() => {
    mocks.aiState = "ready";
    mocks.cached = { brief: null, newSince: 0 };
    mocks.pending = false;
    mocks.result = undefined;
    mocks.error = null;
    mocks.mutate.mockReset();
    mocks.reset.mockReset();
    mocks.setData.mockReset();
  });
  afterEach(cleanup);

  it("shows the cached brief, cited, with the summary label, and never asks the model for it", () => {
    mocks.cached = { brief, newSince: 0 };
    render(<BriefPanel workspaceId="w1" window="visit" changes={changes(5)} />);
    expect(screen.getByText("Search moves to Postgres. [1]")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Decisions" })).toBeTruthy();
    expect(screen.getByText("Sam proposed Postgres for search. [1,2]").tagName).toBe("LI");
    expect(screen.getByText("AI summary of 23 changes. Check the sources.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /update brief/i })).toBeNull();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("asks for a brief once when none is cached, AI is ready and enough changes are eligible", () => {
    const { rerender } = render(<BriefPanel workspaceId="w1" window="visit" changes={changes(3, 4)} />);
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.mutate).toHaveBeenCalledWith({ workspaceId: "w1", window: "visit" });
    rerender(<BriefPanel workspaceId="w1" window="visit" changes={changes(3, 4)} />);
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    // The result is stored as the cached brief, and announced once.
    mocks.onSuccess?.({ status: "ok", brief, cached: false });
    expect(mocks.setData).toHaveBeenCalledWith({ workspaceId: "w1", window: "visit" }, { brief, newSince: 0 });
  });

  it("says when too little happened, without a model call (private changes are not counted)", () => {
    render(<BriefPanel workspaceId="w1" window="visit" changes={changes(2, 9)} />);
    expect(screen.getByText("Not much happened: see the list below.")).toBeTruthy();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("shows new changes since the brief with Update brief, which regenerates", () => {
    mocks.cached = { brief, newSince: 4 };
    render(<BriefPanel workspaceId="w1" window="day" changes={changes(5)} />);
    expect(screen.getByText("4 new things since this brief")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Update brief" }));
    expect(mocks.mutate).toHaveBeenCalledWith({ workspaceId: "w1", window: "day" });
  });

  it("shows the reading state as text while the brief is made", () => {
    mocks.pending = true;
    render(<BriefPanel workspaceId="w1" window="visit" changes={changes(23)} />);
    expect(screen.getByRole("status").textContent).toContain("Reading 23 changes…");
  });

  it("shows why there is no brief when AI is not ready, and calls nothing", () => {
    mocks.aiState = "off";
    render(<BriefPanel workspaceId="w1" window="visit" changes={changes(5)} />);
    expect(screen.getByRole("status", { name: "Catch me up: AI unavailable" }).textContent).toContain("AI is off in Acme.");
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("is absent for a member who hides AI features", () => {
    mocks.aiState = "hidden";
    const { container } = render(<BriefPanel workspaceId="w1" window="visit" changes={changes(5)} />);
    expect(container.innerHTML).toBe("");
  });

  it("shows a failure with Try again, and the not found copy for an empty brief", () => {
    mocks.error = { message: "AI is busy. Try again in 30 seconds." };
    const { rerender } = render(<BriefPanel workspaceId="w1" window="visit" changes={changes(5)} />);
    expect(document.querySelector("p[role=alert]")!.textContent).toBe("AI is busy. Try again in 30 seconds.");
    mocks.error = null;
    mocks.result = { status: "not_found" };
    rerender(<BriefPanel workspaceId="w1" window="visit" changes={changes(5)} />);
    expect(screen.getByText("AI couldn't summarize these changes.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.mutate).toHaveBeenCalled();
  });
});

describe("BriefSources", () => {
  afterEach(cleanup);

  it("lists the brief's cited sources for the rail, and nothing without a brief", () => {
    mocks.aiState = "ready";
    mocks.cached = { brief, newSince: 0 };
    const { rerender, container } = render(<BriefSources workspaceId="w1" window="visit" />);
    expect(screen.getByRole("list", { name: "Sources" }).textContent).toBe("Use Postgres");
    mocks.cached = { brief: null, newSince: 0 };
    rerender(<BriefSources workspaceId="w1" window="visit" />);
    expect(container.innerHTML).toBe("");
  });
});
