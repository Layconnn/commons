import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const W = "c000000000000000000000001";
const mocks = vi.hoisted(() => ({
  statuses: [] as unknown[],
  list: [] as unknown[],
}));

vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({ client: { presence: { set: { mutate: vi.fn().mockResolvedValue({ ok: true }) } } } }),
    presence: {
      statuses: { useQuery: () => ({ data: mocks.statuses }) },
      list: { useQuery: () => ({ data: mocks.list }) },
    },
  },
}));
vi.mock("@/components/live/LiveProvider", () => ({ useLiveConnection: () => ({ driver: "local", channels: [] }) }));

import { PresenceDot, PresenceDotShape } from "./PresenceDot";
import { PresenceProvider } from "./PresenceProvider";
import { StatusText } from "./StatusText";

const status = (overrides = {}) => ({ userId: "ada", statusEmoji: null, statusText: null, statusExpiresAt: null, dndUntil: null, setAway: false, ...overrides });

describe("PresenceDot (FR-30 to FR-34)", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-31T10:00:00")); mocks.statuses = []; mocks.list = []; });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it("shows each state by shape as well as colour", () => {
    const { container } = render(<><PresenceDotShape state="active" name="Ada, Active" /><PresenceDotShape state="away" name="Ada, Away" /><PresenceDotShape state="dnd" name="Ada, Do not disturb" /></>);
    const [active, away, dnd] = [...container.querySelectorAll("[data-presence]")];
    expect(active!.className).toContain("bg-success");
    // Away is a hollow ring; do not disturb carries a bar.
    expect(away!.className).toContain("border-2");
    expect(away!.children).toHaveLength(0);
    expect(dnd!.children).toHaveLength(1);
  });

  it("names the member, their state and status, as the tooltip too", () => {
    mocks.list = [{ userId: "ada", state: "active" }];
    mocks.statuses = [status({ statusEmoji: "🎧", statusText: "Focusing" })];
    render(<PresenceProvider userId="me"><PresenceDot workspaceId={W} userId="ada" label="Ada Lovelace" /></PresenceProvider>);
    const dot = screen.getByRole("img", { name: "Ada Lovelace, Active, 🎧 Focusing" });
    expect(dot.getAttribute("title")).toBe("Ada Lovelace, Active, 🎧 Focusing");
  });

  it("shows away for someone with no active tab, and do not disturb over everything", () => {
    mocks.list = [{ userId: "ada", state: "active" }, { userId: "sam", state: "away" }];
    mocks.statuses = [status({ dndUntil: new Date("2026-12-31T14:00:00") })];
    render(<PresenceProvider userId="me">
      <PresenceDot workspaceId={W} userId="ada" label="Ada" />
      <PresenceDot workspaceId={W} userId="sam" label="Sam" />
    </PresenceProvider>);
    expect(screen.getByRole("img", { name: /^Ada, Do not disturb until/ }).dataset.presence).toBe("dnd");
    expect(screen.getByRole("img", { name: "Sam, Away" }).dataset.presence).toBe("away");
  });

  it("shows someone who set themselves away as away even with an active tab", () => {
    mocks.list = [{ userId: "ada", state: "active" }];
    mocks.statuses = [status({ setAway: true })];
    render(<PresenceProvider userId="me"><PresenceDot workspaceId={W} userId="ada" label="Ada" /></PresenceProvider>);
    expect(screen.getByRole("img", { name: "Ada, Away" })).toBeTruthy();
  });

  it("drops a status and do not disturb at their expiry without a refresh", () => {
    mocks.list = [{ userId: "ada", state: "active" }];
    mocks.statuses = [status({ statusText: "In a meeting", statusExpiresAt: new Date("2026-12-31T10:30:00"), dndUntil: new Date("2026-12-31T10:10:00") })];
    render(<PresenceProvider userId="me"><PresenceDot workspaceId={W} userId="ada" label="Ada" /><StatusText workspaceId={W} userId="ada" /></PresenceProvider>);
    expect(screen.getByRole("img").getAttribute("aria-label")).toMatch(/^Ada, Do not disturb until .*, In a meeting$/);
    expect(screen.getByText("In a meeting")).toBeTruthy();
    act(() => { vi.advanceTimersByTime(10 * 60_000 + 500); });
    expect(screen.getByRole("img", { name: "Ada, Active, In a meeting" })).toBeTruthy();
    act(() => { vi.advanceTimersByTime(20 * 60_000); });
    expect(screen.getByRole("img", { name: "Ada, Active" })).toBeTruthy();
    expect(screen.queryByText("In a meeting")).toBeNull();
  });
});
