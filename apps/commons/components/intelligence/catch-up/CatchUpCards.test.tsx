import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  cards: undefined as undefined | Array<{ workspaceId: string; workspaceName: string; count: number; since: string }>,
  pathname: "/workspace/w1",
  invalidate: vi.fn(),
  listeners: [] as Array<(notice: Record<string, unknown>) => void>,
}));

vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    catchUp: { homeCards: { useQuery: () => ({ data: mocks.cards, dataUpdatedAt: Date.now() }) } },
    useUtils: () => ({ catchUp: { homeCards: { invalidate: mocks.invalidate } } }),
  },
}));
vi.mock("@/components/live/LiveProvider", () => ({
  useLiveNotices: (listener: (notice: Record<string, unknown>) => void) => { mocks.listeners.push(listener); },
}));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));

import { CatchUpButton } from "./CatchUpButton";
import { CatchUpCards, REFRESH_MS } from "./CatchUpCards";

// Only the latest render's listener matters (useLiveNotices keeps the latest).
const notify = (notice: Record<string, unknown>) => mocks.listeners.at(-1)!({ at: 1, w: "w1", ...notice });

// Home's cards and the navigation entry (H6 FRD, F3.1, FR-24).
describe("CatchUpCards", () => {
  beforeEach(() => { mocks.cards = undefined; });
  afterEach(cleanup);

  it("shows one card per workspace with changes, linking to its Catch me up", () => {
    const since = new Date(Date.now() - 60_000);
    mocks.cards = [
      { workspaceId: "w1", workspaceName: "Acme", count: 23, since: since.toISOString() },
      { workspaceId: "w2", workspaceName: "Globex", count: 1, since: since.toISOString() },
    ];
    render(<CatchUpCards />);
    expect(screen.getByRole("heading", { name: "Catch me up" })).toBeTruthy();
    const cards = within(screen.getByRole("list", { name: "Catch me up" })).getAllByRole("link");
    expect(cards.map((card) => card.getAttribute("href"))).toEqual(["/workspace/w1/catch-up", "/workspace/w2/catch-up"]);
    expect(cards[0]!.textContent).toMatch(/^Acme23 changes since /);
    expect(cards[1]!.textContent).toMatch(/^Globex1 change since /);
  });

  it("refreshes at most once every 30 seconds on workspace changes, always ending with the latest counts", () => {
    vi.useFakeTimers();
    try {
      mocks.invalidate.mockClear();
      render(<CatchUpCards />);
      notify({ k: "message.created", t: "t1", c: "c1" });
      expect(mocks.invalidate).toHaveBeenCalledTimes(1);
      // A burst within the interval waits for one trailing refresh.
      for (let i = 0; i < 20; i++) notify({ k: "comment.created", d: "d1", c: `c${i}` });
      expect(mocks.invalidate).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(REFRESH_MS);
      expect(mocks.invalidate).toHaveBeenCalledTimes(2);
      // Notices Catch me up does not count never refresh the cards.
      vi.advanceTimersByTime(REFRESH_MS);
      notify({ k: "typing", t: "t1" });
      notify({ k: "intelligence.usage" });
      notify({ k: "catchup.brief", u: "u1", s: "p" });
      expect(mocks.invalidate).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders nothing while loading or when nothing changed: Home stays calm", () => {
    const { container, rerender } = render(<CatchUpCards />);
    expect(container.innerHTML).toBe("");
    mocks.cards = [];
    rerender(<CatchUpCards />);
    expect(container.innerHTML).toBe("");
  });
});

describe("CatchUpButton", () => {
  afterEach(cleanup);

  it("links to the workspace's Catch me up and marks it current there", () => {
    mocks.pathname = "/workspace/w1";
    const { rerender } = render(<CatchUpButton workspaceId="w1" />);
    const link = screen.getByRole("link", { name: "Catch me up" });
    expect(link.getAttribute("href")).toBe("/workspace/w1/catch-up");
    expect(link.getAttribute("aria-current")).toBeNull();
    mocks.pathname = "/workspace/w1/catch-up";
    rerender(<CatchUpButton workspaceId="w1" />);
    expect(screen.getByRole("link", { name: "Catch me up" }).getAttribute("aria-current")).toBe("page");
  });

  it("keeps an accessible name when the sidebar is collapsed", () => {
    const onNavigate = vi.fn();
    render(<CatchUpButton workspaceId="w1" collapsed onNavigate={onNavigate} />);
    const link = screen.getByRole("link", { name: "Catch me up" });
    expect(link.textContent).toBe("");
    // jsdom cannot navigate; the click is what matters.
    link.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(link);
    expect(onNavigate).toHaveBeenCalled();
  });
});
