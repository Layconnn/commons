import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import type { CatchUpChanges, ChangeItem } from "@repo/validators/intelligence";

import { WhatChanged } from "./WhatChanged";

// What changed (H6 FRD, F3.5, FR-19): sections, counts, links; no AI.
const now = Date.now();
const item = (overrides: Partial<ChangeItem>): ChangeItem => ({
  key: "d1", section: "decisions", kind: "decision.proposed", title: "Use Postgres for search", detail: "Proposed",
  href: "/workspace/w1/decisions/d1", at: new Date(now - 5 * 60_000).toISOString(), count: 1, mentions: 0, actor: "Sam Okoro", eligible: true, ...overrides,
});
const changes = (overrides: Partial<CatchUpChanges> = {}): CatchUpChanges => ({
  window: "visit", from: new Date(now - 60 * 60_000).toISOString(), to: new Date(now).toISOString(), capped: false, total: 3,
  sections: [
    { key: "decisions", title: "Decisions", items: [item({})] },
    { key: "channels", title: "Channels", items: [item({ key: "c1", section: "channels", kind: "channel.messages", title: "#general", detail: "4 new messages · 1 mentions you", href: "/workspace/w1/c/c1", mentions: 1, actor: null })] },
    { key: "direct", title: "Direct messages", items: [item({ key: "c2", section: "direct", kind: "direct.messages", title: "Sam Okoro", detail: "2 new messages", href: "/workspace/w1/c/c2", actor: null, eligible: false })] },
  ],
  ...overrides,
});
const noop = () => {};

describe("WhatChanged", () => {
  afterEach(cleanup);

  it("groups changes by section with counts, each linked, with who and when", () => {
    render(<WhatChanged changes={changes()} loading={false} error={false} onRetry={noop} now={now} />);
    expect(screen.getByRole("heading", { name: "What changed · 3" })).toBeTruthy();
    const decisions = screen.getByRole("list", { name: "Decisions" });
    const link = within(decisions).getByRole("link", { name: "Use Postgres for search" });
    expect(link.getAttribute("href")).toBe("/workspace/w1/decisions/d1");
    expect(decisions.textContent).toContain("Proposed · by Sam Okoro");
    expect(decisions.textContent).toContain("5 minutes ago");
    expect(within(screen.getByRole("list", { name: "Channels" })).getByText("1 @you")).toBeTruthy();
    expect(screen.getByRole("heading", { name: /^Direct messages/ }).textContent).toBe("Direct messages1");
  });

  it("says the member is caught up when nothing changed", () => {
    render(<WhatChanged changes={changes({ total: 0, sections: [] })} loading={false} error={false} onRetry={noop} now={now} />);
    expect(screen.getByText(/^You're caught up\. Nothing changed since /)).toBeTruthy();
  });

  it("explains a capped window and a list cut at 200", () => {
    render(<WhatChanged changes={changes({ capped: true, total: 250 })} loading={false} error={false} onRetry={noop} now={now} />);
    expect(screen.getByText("A lot happened. Here is the last week.")).toBeTruthy();
    expect(screen.getByText("Showing the 3 most recent of 250 changes.")).toBeTruthy();
  });

  it("shows loading as text for assistive technology and offers a retry on error", () => {
    const onRetry = vi.fn();
    const { rerender } = render(<WhatChanged changes={undefined} loading error={false} onRetry={onRetry} now={now} />);
    expect(screen.getByRole("status", { name: "Loading what changed" })).toBeTruthy();
    rerender(<WhatChanged changes={undefined} loading={false} error onRetry={onRetry} now={now} />);
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(onRetry).toHaveBeenCalled();
  });
});
