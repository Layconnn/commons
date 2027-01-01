import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import type { AiStateView, DecisionCardView, SourceView } from "@repo/validators/intelligence";

const mocks = vi.hoisted(() => ({
  state: null as AiStateView | null,
  refetch: vi.fn(),
  feedback: vi.fn(),
  feedbackState: { isPending: false, isError: false, isSuccess: false },
  preferences: { saved: true, aiFeatures: true, aiDigest: true } as Record<string, unknown> | undefined,
  save: vi.fn(),
}));

vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({ preferences: { get: { setData: vi.fn() } }, intelligence: { state: { invalidate: vi.fn() } } }),
    intelligence: {
      state: { useQuery: () => ({ data: mocks.state, refetch: mocks.refetch }) },
      feedback: { useMutation: () => ({ mutate: mocks.feedback, ...mocks.feedbackState }) },
    },
    preferences: {
      get: { useQuery: () => ({ data: mocks.preferences }) },
      update: { useMutation: () => ({ mutate: mocks.save, isPending: false, error: null, variables: undefined }) },
    },
  },
}));

import { AiAvailability } from "./AiAvailability";
import { AiFeedback } from "./AiFeedback";
import { AiLabel } from "./AiLabel";
import { AiSettings } from "./AiSettings";
import { CitedText } from "./CitedText";
import { DecisionCard } from "./DecisionCard";
import { SourceList, sourceDate } from "./SourceList";

const workspaceId = "c000000000000000000000001";
const left = { user: 40, workspace: 200, userLimit: 40, workspaceLimit: 200 };
const stateOf = (state: Partial<AiStateView>): AiStateView => ({ state: "ready", terms: "free", workspaceName: "Acme", canManage: false, left, ...state });

const sources: SourceView[] = [
  { n: 1, type: "decision", title: "Use Postgres for search", place: "Acme", date: "2026-12-03", href: "/workspace/w/decisions/d1", author: "Ada" },
  { n: 2, type: "message", title: "#general", place: "#general", date: "2026-12-04T10:00:00.000Z", href: "/workspace/w/channels/c1?message=m1", author: null },
];

// H6 FRD FR-1: exactly one state per entry point.
describe("AiAvailability", () => {
  beforeEach(() => { mocks.state = null; mocks.refetch.mockReset(); });
  afterEach(() => { cleanup(); vi.useRealTimers(); });
  const view = (compact = false) => render(<AiAvailability workspaceId={workspaceId} feature="ASK" compact={compact}><button type="button">Ask</button></AiAvailability>);

  it("renders its children only when ready", () => {
    mocks.state = stateOf({ state: "ready" });
    view();
    expect(screen.getByRole("button", { name: "Ask" })).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("renders nothing while loading or when the member hides AI", () => {
    view();
    expect(screen.queryByRole("button", { name: "Ask" })).toBeNull();
    cleanup();
    mocks.state = stateOf({ state: "hidden" });
    const { container } = view();
    expect(container.textContent).toBe("");
  });

  it.each([
    [{ state: "not_configured" as const }, "AI isn't set up on this server. Everything else works as usual."],
    [{ state: "off" as const }, "AI is off in Acme."],
    [{ state: "paused" as const }, "AI is paused until a manager accepts the new terms."],
    [{ state: "limited" as const, limit: "user" as const }, "You've used today's 40 AI requests. They reset at 00:00 in your time zone."],
    [{ state: "limited" as const, limit: "workspace" as const }, "Acme has used today's 200 AI requests. They reset at 00:00 UTC."],
    [{ state: "limited" as const, limit: "app" as const }, "Commons has used today's AI requests. They reset at 00:00 UTC."],
    [{ state: "busy" as const, retryAfterMs: 30_000 }, "AI is busy. Try again in 30 seconds."],
  ])("shows one state instead of the entry point: %o", (state, message) => {
    mocks.state = stateOf(state);
    view();
    expect(screen.queryByRole("button", { name: "Ask" })).toBeNull();
    expect(screen.getByRole("status").textContent).toContain(message);
  });

  it("links managers to the settings when AI is off or paused", () => {
    mocks.state = stateOf({ state: "off", canManage: true });
    view(true);
    expect(screen.getByRole("link", { name: "Open Intelligence settings" }).getAttribute("href")).toBe(`/workspace/${workspaceId}/settings#intelligence-title`);
    cleanup();
    mocks.state = stateOf({ state: "paused", canManage: false });
    view(true);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("looks again once a busy pause has passed", () => {
    vi.useFakeTimers();
    mocks.state = stateOf({ state: "busy", retryAfterMs: 2_000 });
    view();
    expect(mocks.refetch).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2_600);
    expect(mocks.refetch).toHaveBeenCalledTimes(1);
  });
});

// FR-11, FR-12, NFR-12: plain text, numbered links from Commons' sources only.
describe("CitedText", () => {
  afterEach(cleanup);

  it("renders model text as text with its citation links", () => {
    render(<CitedText value={{ text: "We chose Postgres. <b>Bold</b> https://evil.example", cites: [1, 2, 7, 1] }} sources={sources} />);
    const paragraph = screen.getByText(/We chose Postgres/);
    expect(paragraph.tagName).toBe("P");
    expect(paragraph.textContent).toContain("<b>Bold</b> https://evil.example");
    expect(paragraph.querySelector("b")).toBeNull();
    const links = within(paragraph).getAllByRole("link");
    expect(links.map((link) => [link.getAttribute("aria-label"), link.getAttribute("href")])).toEqual([
      ["Source 1: Use Postgres for search", "/workspace/w/decisions/d1"],
      ["Source 2: #general", "/workspace/w/channels/c1?message=m1"],
    ]);
  });

  it("renders as a list item or inline", () => {
    render(<ul><CitedText as="li" value={{ text: "A bullet", cites: [] }} sources={sources} /></ul>);
    expect(screen.getByRole("listitem").textContent).toBe("A bullet");
  });
});

describe("SourceList", () => {
  afterEach(cleanup);

  it("lists numbered sources with type labels, places and dates, and folds on phones", () => {
    render(<SourceList sources={[sources[1]!, sources[0]!]} />);
    expect(screen.getByRole("heading", { name: "Sources (2)" })).toBeTruthy();
    const items = screen.getAllByRole("listitem");
    expect(items[0]!.textContent).toContain("Use Postgres for search");
    expect(items[0]!.textContent).toContain("Decision");
    expect(items[1]!.textContent).toContain("Message");
    expect(screen.getByRole("link", { name: "Source 1: Use Postgres for search" }).getAttribute("href")).toBe("/workspace/w/decisions/d1");
    const toggle = screen.getByRole("button", { name: "Show sources" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Hide sources" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("adds the free-terms notice when private sources were left out (FR-30)", () => {
    render(<SourceList sources={[]} skippedPrivate={2} />);
    expect(screen.getByText("AI can't read private channels, direct messages or private pages on this server.")).toBeTruthy();
  });

  it("renders nothing without sources", () => {
    const { container } = render(<SourceList sources={[]} />);
    expect(container.textContent).toBe("");
  });

  it("formats a calendar day without shifting it", () => {
    expect(sourceDate("2026-12-03")).toMatch(/3/);
    expect(sourceDate("not a date")).toBe("not a date");
  });
});

describe("DecisionCard", () => {
  afterEach(cleanup);
  const card: DecisionCardView = {
    id: "d1", number: 7, question: "Use Postgres for search?", type: "GENERAL", status: "SUPERSEDED", owner: "Ada", decidedAt: "2026-12-03T10:00:00.000Z",
    reason: "One database to run.", dissentCount: 1, replacedBy: { id: "d2", question: "Use Meilisearch?", status: "DECIDED" }, aiAssisted: true,
    href: "/workspace/w/decisions/d1",
  };

  it("shows the status chip, number, owner, date, dissent and replacement from the database", () => {
    render(<DecisionCard card={card} />);
    expect(screen.getByText("Replaced")).toBeTruthy();
    expect(screen.getByText(/Decision 7/)).toBeTruthy();
    expect(screen.getByText(/AI-assisted draft/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Use Postgres for search?" }).getAttribute("href")).toBe("/workspace/w/decisions/d1");
    expect(screen.getByText(/Owner Ada · Decided .* · 1 dissent/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Use Meilisearch?" }).getAttribute("href")).toBe("/workspace/w/decisions/d2");
  });
});

describe("AiLabel", () => {
  afterEach(cleanup);
  it("labels AI output", () => {
    render(<AiLabel />);
    expect(screen.getByText("AI answer. Check the sources.")).toBeTruthy();
    cleanup();
    render(<AiLabel text="AI summary of 23 changes. Check the sources." />);
    expect(screen.getByText("AI summary of 23 changes. Check the sources.")).toBeTruthy();
  });
});

// FR-9.
describe("AiFeedback", () => {
  beforeEach(() => { mocks.feedback.mockReset(); mocks.feedbackState = { isPending: false, isError: false, isSuccess: false }; });
  afterEach(cleanup);

  it("renders nothing without a usage row", () => {
    const { container } = render(<AiFeedback usageId={null} feature="ASK" />);
    expect(container.textContent).toBe("");
  });

  it("rates Helpful, or Not helpful with an optional reason", () => {
    render(<AiFeedback usageId="42" feature="ASK" />);
    const helpful = screen.getByRole("button", { name: "Helpful" });
    fireEvent.click(helpful);
    expect(mocks.feedback).toHaveBeenLastCalledWith({ usageId: "42", rating: "HELPFUL" }, expect.anything());
    expect(helpful.getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("radio")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Not helpful" }));
    expect(mocks.feedback).toHaveBeenLastCalledWith({ usageId: "42", rating: "NOT_HELPFUL" }, expect.anything());
    expect(screen.getAllByRole("radio").map((radio) => radio.parentElement!.textContent)).toEqual(["Wrong", "Missed a source", "Not useful", "Other"]);
    fireEvent.click(screen.getByRole("radio", { name: "Missed a source" }));
    expect(mocks.feedback).toHaveBeenLastCalledWith({ usageId: "42", rating: "NOT_HELPFUL", reason: "MISSING_SOURCE" }, expect.anything());
  });

  it("goes back to the earlier choice when saving fails", () => {
    render(<AiFeedback usageId="42" feature="ASK" />);
    fireEvent.click(screen.getByRole("button", { name: "Helpful" }));
    const [, options] = mocks.feedback.mock.calls[0]!;
    act(() => options.onError());
    expect(screen.getByRole("button", { name: "Helpful" }).getAttribute("aria-pressed")).toBe("false");
  });
});

// F2, FR-4.
describe("AiSettings", () => {
  beforeEach(() => { mocks.save.mockReset(); mocks.preferences = { saved: true, aiFeatures: true, aiDigest: false }; });
  afterEach(cleanup);

  it("shows and saves both AI preferences", () => {
    render(<AiSettings />);
    expect(screen.getByRole("heading", { name: "AI features" })).toBeTruthy();
    const features = screen.getByRole("switch", { name: /Show AI features/ }) as HTMLInputElement;
    const digest = screen.getByRole("switch", { name: /AI summary in my daily digest/ }) as HTMLInputElement;
    expect([features.checked, digest.checked]).toEqual([true, false]);
    fireEvent.click(features);
    expect(mocks.save).toHaveBeenLastCalledWith({ aiFeatures: false });
    fireEvent.click(digest);
    expect(mocks.save).toHaveBeenLastCalledWith({ aiDigest: true });
  });

  it("waits for the saved preferences before allowing a change", () => {
    mocks.preferences = undefined;
    render(<AiSettings />);
    expect((screen.getByRole("switch", { name: /Show AI features/ }) as HTMLInputElement).disabled).toBe(true);
  });
});
