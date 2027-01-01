import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import type { CatchUpChanges } from "@repo/validators/intelligence";

const mocks = vi.hoisted(() => ({
  changesInputs: [] as Array<{ workspaceId: string; window: string }>,
  changes: undefined as undefined | CatchUpChanges,
  needs: [] as unknown[],
  markCaughtUp: vi.fn(),
  onCaughtUp: undefined as undefined | (() => void),
  invalidate: vi.fn(),
}));

vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({ catchUp: { changes: { invalidate: mocks.invalidate }, cachedBrief: { invalidate: mocks.invalidate }, homeCards: { invalidate: mocks.invalidate } } }),
    catchUp: {
      changes: { useQuery: (input: { workspaceId: string; window: string }) => { mocks.changesInputs.push(input); return { data: mocks.changes, dataUpdatedAt: Date.now(), isLoading: !mocks.changes, isFetching: false, error: null, refetch: vi.fn() }; } },
      markCaughtUp: { useMutation: (options: { onSuccess: () => void }) => { mocks.onCaughtUp = options.onSuccess; return { mutate: mocks.markCaughtUp, isPending: false, error: null }; } },
    },
    home: { needsYou: { useQuery: () => ({ data: { items: mocks.needs, total: mocks.needs.length } }) } },
  },
}));
vi.mock("@/hooks/useHome", () => ({ useDismissNeeds: () => ({ dismiss: { mutate: vi.fn(), isPending: false } }) }));
vi.mock("@/components/home/NeedItems", () => ({ NeedList: ({ items }: { items: { id: string; title: string }[] }) => <ul aria-label="Needs you">{items.map((item) => <li key={item.id}>{item.title}</li>)}</ul> }));
vi.mock("./BriefPanel", () => ({ BriefPanel: () => <section aria-label="Brief" />, BriefSources: () => null }));

import { CatchUpPage } from "./CatchUpPage";

// Catch me up (H6 FRD, F3, FR-18, FR-20, FR-23).
const now = Date.now();
const changes = (total: number): CatchUpChanges => ({
  window: "visit", from: new Date(now - 60 * 60_000).toISOString(), to: new Date(now).toISOString(), capped: false, total,
  sections: total ? [{ key: "discussions", title: "Discussions", items: [{ key: "d1", section: "discussions", kind: "discussion.created", title: "Pricing", detail: "Started", href: "/workspace/w1/discussions/d1", at: new Date(now).toISOString(), count: 1, mentions: 0, actor: "Sam", eligible: true }] }] : [],
});

describe("CatchUpPage", () => {
  beforeEach(() => {
    sessionStorage.clear();
    mocks.changesInputs = [];
    mocks.changes = changes(1);
    mocks.needs = [];
    mocks.markCaughtUp.mockReset();
    mocks.invalidate.mockReset();
  });
  afterEach(cleanup);

  it("starts since the last visit, names the window, and keeps a chosen preset for the session", () => {
    const { unmount } = render(<CatchUpPage workspaceId="w1" />);
    expect(screen.getByRole("heading", { name: "Catch me up" })).toBeTruthy();
    expect(screen.getByText(/^Since your last visit · /)).toBeTruthy();
    const select = screen.getByRole("combobox", { name: "Window" }) as HTMLSelectElement;
    expect(select.value).toBe("visit");
    fireEvent.change(select, { target: { value: "3days" } });
    expect(mocks.changesInputs.at(-1)).toEqual({ workspaceId: "w1", window: "3days" });
    unmount();
    render(<CatchUpPage workspaceId="w1" />);
    expect((screen.getByRole("combobox", { name: "Window" }) as HTMLSelectElement).value).toBe("3days");
  });

  it("puts what needs the member in this workspace first, from Home's provider", () => {
    mocks.needs = [
      { id: "n1", kind: "MENTION", title: "Here", workspace: { id: "w1", name: "Acme" } },
      { id: "n2", kind: "MENTION", title: "Elsewhere", workspace: { id: "w2", name: "Globex" } },
    ];
    render(<CatchUpPage workspaceId="w1" />);
    const list = screen.getByRole("list", { name: "Needs you" });
    expect(within(list).getAllByRole("listitem").map((node) => node.textContent)).toEqual(["Here"]);
    expect(screen.getByRole("heading", { name: "Needs you · 1" })).toBeTruthy();
  });

  it("marks the workspace as caught up and returns to the visit window", () => {
    sessionStorage.setItem("catchUp:window:w1", "week");
    render(<CatchUpPage workspaceId="w1" />);
    fireEvent.click(screen.getByRole("button", { name: "Mark as caught up" }));
    expect(mocks.markCaughtUp).toHaveBeenCalledWith({ workspaceId: "w1" });
    mocks.changes = changes(0);
    act(() => { mocks.onCaughtUp?.(); });
    expect(mocks.invalidate).toHaveBeenCalled();
    expect((screen.getByRole("combobox", { name: "Window" }) as HTMLSelectElement).value).toBe("visit");
    expect(screen.getByText(/^You're caught up\./)).toBeTruthy();
    // Nothing to summarize: no brief panel.
    expect(screen.queryByRole("region", { name: "Brief" })).toBeNull();
  });
});
