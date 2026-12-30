import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mutation = () => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null as null | { message: string; data?: { code?: string } } });
const mocks = vi.hoisted(() => ({
  mine: null as unknown,
  actions: {} as Record<string, ReturnType<typeof mutation>>,
}));

vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({ presence: { mine: { setData: vi.fn() }, statuses: { invalidate: vi.fn() }, list: { invalidate: vi.fn() } } }),
    presence: {
      mine: { useQuery: () => ({ data: mocks.mine }) },
      setStatus: { useMutation: () => mocks.actions.setStatus },
      clearStatus: { useMutation: () => mocks.actions.clearStatus },
      setDnd: { useMutation: () => mocks.actions.setDnd },
      setAway: { useMutation: () => mocks.actions.setAway },
    },
  },
}));

import { StatusMenu } from "./StatusMenu";

const status = (overrides = {}) => ({ userId: "me", statusEmoji: null, statusText: null, statusExpiresAt: null, dndUntil: null, setAway: false, ...overrides });

describe("StatusMenu (F8; FR-30 to FR-32)", () => {
  beforeEach(() => {
    mocks.mine = status();
    mocks.actions = { setStatus: mutation(), clearStatus: mutation(), setDnd: mutation(), setAway: mutation() };
  });
  afterEach(() => { cleanup(); });

  it("sets a status from a suggestion, in the member's time zone", async () => {
    const user = userEvent.setup();
    render(<StatusMenu />);
    await user.click(screen.getByRole("button", { name: "Set a status" }));
    const dialog = screen.getByRole("dialog", { name: "Set a status" });
    await user.click(within(dialog).getByRole("button", { name: /In a meeting/ }));
    expect((within(dialog).getByRole("textbox", { name: "Status" }) as HTMLInputElement).value).toBe("In a meeting");
    expect((within(dialog).getByRole("combobox", { name: "Clear after" }) as HTMLSelectElement).value).toBe("1h");
    await user.click(within(dialog).getByRole("button", { name: "Save status" }));
    expect(mocks.actions.setStatus!.mutate).toHaveBeenCalledWith(expect.objectContaining({ emoji: "📅", text: "In a meeting", clearAfter: "1h", timeZone: expect.any(String) }));
  });

  it("asks for status text before saving", async () => {
    const user = userEvent.setup();
    render(<StatusMenu />);
    await user.click(screen.getByRole("button", { name: "Set a status" }));
    await user.click(screen.getByRole("button", { name: "Save status" }));
    expect(screen.getByText("Write a status.", { selector: "p[role=alert]" })).toBeTruthy();
    expect(mocks.actions.setStatus!.mutate).not.toHaveBeenCalled();
  });

  it("shows the current status with when it clears, and clears it", async () => {
    const user = userEvent.setup();
    mocks.mine = status({ statusEmoji: "🌴", statusText: "On holiday" });
    render(<StatusMenu />);
    expect(screen.getByText("🌴 On holiday")).toBeTruthy();
    expect(screen.getByText("Doesn't clear")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Clear status: 🌴 On holiday" }));
    expect(mocks.actions.clearStatus!.mutate).toHaveBeenCalled();
  });

  it("turns on do not disturb for a chosen time, and ends it early", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<StatusMenu />);
    const toggle = screen.getByRole("button", { name: "Do not disturb" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await user.click(toggle);
    const before = Date.now();
    await user.click(screen.getByRole("button", { name: "1 hour" }));
    const until = (mocks.actions.setDnd!.mutate.mock.calls[0]![0] as { until: Date }).until;
    expect(until.getTime() - before).toBeGreaterThanOrEqual(59 * 60_000);
    expect(until.getTime() - before).toBeLessThanOrEqual(61 * 60_000);
    expect(screen.getByRole("button", { name: "Until tomorrow 09:00" })).toBeTruthy();

    mocks.mine = status({ dndUntil: new Date(Date.now() + 60 * 60_000) });
    rerender(<StatusMenu />);
    expect(screen.getByText(/^Do not disturb until /)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "End do not disturb" }));
    expect(mocks.actions.setDnd!.mutate).toHaveBeenLastCalledWith({ until: null });
  });

  it("sets yourself as away with a switch", async () => {
    const user = userEvent.setup();
    render(<StatusMenu />);
    const away = screen.getByRole("switch", { name: "Set yourself as away" });
    expect((away as HTMLInputElement).checked).toBe(false);
    await user.click(away);
    expect(mocks.actions.setAway!.mutate).toHaveBeenCalledWith({ away: true });
  });

  it("shows a refusal from the server", () => {
    mocks.actions.setAway!.error = { message: "Too many requests.", data: { code: "TOO_MANY_REQUESTS" } };
    render(<StatusMenu />);
    expect(screen.getByText("Too many requests.", { selector: "p[role=alert]" })).toBeTruthy();
  });
});
