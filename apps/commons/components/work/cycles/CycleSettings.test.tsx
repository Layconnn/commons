import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import type { CycleSettings as Data } from "@repo/validators/cycle";

const mocks = vi.hoisted(() => ({
  data: null as Data | null,
  mutate: vi.fn(),
  pending: false,
  error: null as { message: string; data: { code: string } } | null,
}));

vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({ cycle: { settings: { setData: vi.fn() }, list: { invalidate: vi.fn() }, get: { invalidate: vi.fn() }, report: { invalidate: vi.fn() }, trend: { invalidate: vi.fn() } } }),
    cycle: {
      settings: { useQuery: () => ({ data: mocks.data, error: null, isFetching: false, refetch: vi.fn() }) },
      updateSettings: { useMutation: () => ({ mutate: mocks.mutate, isPending: mocks.pending, error: mocks.error, isSuccess: false }) },
    },
  },
}));

import { CycleSettings } from "./CycleSettings";

const workspaceId = "c000000000000000000000001";
const off: Data = { enabled: false, weeks: 2, startDay: 1, timeZone: null, rollover: true, canManage: true };
const on: Data = { enabled: true, weeks: 2, startDay: 1, timeZone: "Africa/Lagos", rollover: true, canManage: true };

// Work FRD F10.1, FR-38, FR-46: managers turn cycles on, change them and turn them off.
describe("CycleSettings", () => {
  beforeEach(() => {
    mocks.data = off;
    mocks.mutate.mockReset();
    mocks.pending = false;
    mocks.error = null;
  });
  afterEach(cleanup);

  it("turns cycles on with length, start day, time zone and roll-over", () => {
    render(<CycleSettings workspaceId={workspaceId} canManage />);
    expect(screen.getByRole("heading", { name: "Cycles" })).toBeTruthy();
    const toggle = screen.getByRole("switch", { name: "Cycles" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    fireEvent.change(screen.getByRole("combobox", { name: "Length" }), { target: { value: "3" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Start day" }), { target: { value: "4" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Time zone" }), { target: { value: "UTC" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Move unfinished tasks to the next cycle/ }));
    fireEvent.click(screen.getByRole("button", { name: "Turn on cycles" }));
    expect(mocks.mutate).toHaveBeenCalledWith({ workspaceId, enabled: true, weeks: 3, startDay: 4, timeZone: "UTC", rollover: false }, expect.anything());
  });

  it("saves changes only when something changed, and confirms before turning off", () => {
    mocks.data = on;
    render(<CycleSettings workspaceId={workspaceId} canManage />);
    expect(screen.getByText(/2 weeks, starting Monday at 00:00 \(Africa\/Lagos\)/)).toBeTruthy();
    const save = screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByRole("combobox", { name: "Length" }), { target: { value: "1" } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    expect(mocks.mutate).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: true, weeks: 1, timeZone: "Africa/Lagos" }), expect.anything());

    fireEvent.click(screen.getByRole("switch", { name: "Cycles" }));
    const dialog = screen.getByRole("dialog", { name: "Turn off cycles?" });
    expect(within(dialog).getByText(/Upcoming cycles are deleted/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Turn off cycles" }));
    expect(mocks.mutate).toHaveBeenLastCalledWith({ workspaceId, enabled: false }, expect.anything());
  });

  it("is read-only for members", () => {
    mocks.data = { ...on, canManage: false };
    render(<CycleSettings workspaceId={workspaceId} canManage={false} />);
    expect(screen.queryByRole("switch")).toBeNull();
    expect((screen.getByRole("combobox", { name: "Length" }) as HTMLSelectElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.getByText("Only admins and the owner can change this.")).toBeTruthy();
  });

  it("shows the server's reason in an alert", () => {
    mocks.data = on;
    mocks.error = { message: "Only a workspace owner or admin can change cycles.", data: { code: "FORBIDDEN" } };
    const { container } = render(<CycleSettings workspaceId={workspaceId} canManage />);
    expect(container.querySelector("p[role=alert]")?.textContent).toBe("Only a workspace owner or admin can change cycles.");
  });
});
