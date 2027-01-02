import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { renderUi as render } from "@/components/ui/rowMenu.testing";

import type { AiSettingsView, UsageSummary } from "@repo/validators/intelligence";

const mocks = vi.hoisted(() => ({
  view: null as AiSettingsView | null,
  usage: null as UsageSummary | null,
  usageError: null as { data: { code: string } } | null,
  mutate: vi.fn(),
  pending: false,
  error: null as { message: string; data: { code: string } } | null,
}));

vi.mock("@/hooks/useWorkspace", () => ({ useWorkspaceDetail: () => ({ data: { name: "Acme" } }) }));
vi.mock("@/components/workspace/WorkspaceSettings", () => ({
  WorkspaceSection: ({ id, title, intro, children }: { id: string; title: string; intro?: string; children: React.ReactNode }) => <section aria-labelledby={id}><h2 id={id}>{title}</h2>{intro ? <p>{intro}</p> : null}{children}</section>,
}));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({ intelligence: { settings: { setData: vi.fn() }, state: { invalidate: vi.fn() }, usage: { invalidate: vi.fn() } } }),
    intelligence: {
      settings: { useQuery: () => ({ data: mocks.view, error: null, isFetching: false, refetch: vi.fn() }) },
      usage: { useQuery: () => ({ data: mocks.usage, error: mocks.usageError, isFetching: false, refetch: vi.fn() }) },
      setEnabled: { useMutation: () => ({ mutate: mocks.mutate, isPending: mocks.pending, error: mocks.error, reset: vi.fn() }) },
    },
  },
}));

import { changedLine, IntelligenceSettings, settingsPhase } from "./IntelligenceSettings";
import { featureTotals, helpfulLabel, todayLabel, usageDays } from "./UsagePanel";

const workspaceId = "c000000000000000000000001";
const base: AiSettingsView = {
  state: { state: "off", terms: "free" }, enabled: false, termsVersion: null, currentTermsVersion: "free-2026-12",
  changedBy: null, changedAt: null, disclosure: [], canManage: true, configured: true,
};
const on: AiSettingsView = { ...base, state: { state: "ready", terms: "free" }, enabled: true, termsVersion: "free-2026-12", changedBy: "Ada Lovelace", changedAt: "2027-01-02T10:00:00.000Z" };
const today = new Date().toISOString().slice(0, 10);

// H6 FRD F1, FR-1 to FR-3, FR-8: the switch, the disclosure, terms and usage.
describe("IntelligenceSettings", () => {
  beforeEach(() => {
    mocks.view = base;
    mocks.usage = { today: { requests: 0, limit: 200 }, days: [], helpfulShare: null, ratings: 0 };
    mocks.usageError = null;
    mocks.mutate.mockReset();
    mocks.pending = false;
    mocks.error = null;
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it("turns AI on only after the disclosure is acknowledged", () => {
    render(<IntelligenceSettings workspaceId={workspaceId} canManage />);
    expect(screen.getByRole("heading", { name: "Intelligence" })).toBeTruthy();
    expect(screen.getByText("Off. Nothing in this workspace is sent to an AI model.")).toBeTruthy();
    const toggle = screen.getByRole("switch", { name: "Use AI in Acme" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    const dialog = screen.getByRole("dialog", { name: "Turn on AI in Acme?" });
    expect(within(dialog).getByText("Google's Gemini API.")).toBeTruthy();
    expect(within(dialog).getByText(/never private channels, direct messages or private pages/)).toBeTruthy();
    expect(within(dialog).getByText(/Google may use what is sent to improve its products/)).toBeTruthy();
    const confirm = within(dialog).getByRole("button", { name: "Turn on AI" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "I understand and want to use AI in Acme" }));
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    expect(mocks.mutate).toHaveBeenCalledWith({ workspaceId, enabled: true, acceptTerms: true }, expect.anything());
  });

  it("turns AI off without a dialog and offers Undo for 10 seconds", () => {
    vi.useFakeTimers();
    mocks.view = on;
    const { rerender } = render(<IntelligenceSettings workspaceId={workspaceId} canManage />);
    expect(screen.getByText(/Turned on by Ada Lovelace on/)).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: "Use AI in Acme" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.mutate).toHaveBeenCalledWith({ workspaceId, enabled: false }, expect.anything());
    mocks.view = { ...on, enabled: false, state: { state: "off", terms: "free" }, changedBy: "Olu" };
    act(() => { mocks.mutate.mock.calls[0]![1].onSuccess(); });
    rerender(<IntelligenceSettings workspaceId={workspaceId} canManage />);
    expect(screen.getByRole("status").textContent).toContain("AI is off. Cached AI summaries were deleted.");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(mocks.mutate).toHaveBeenLastCalledWith({ workspaceId, enabled: true, acceptTerms: true }, expect.anything());
    act(() => { vi.advanceTimersByTime(10_001); });
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("shows paused terms and the review dialog to managers", () => {
    mocks.view = { ...on, state: { state: "paused", terms: "free" }, termsVersion: "free-2025-06" };
    render(<IntelligenceSettings workspaceId={workspaceId} canManage />);
    expect(screen.getByText("Paused")).toBeTruthy();
    expect(screen.getByText(/AI is paused until a manager accepts the new terms/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Review the new terms" }));
    const dialog = screen.getByRole("dialog", { name: "Accept the new AI terms" });
    fireEvent.click(within(dialog).getByRole("checkbox"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Accept and turn on AI" }));
    expect(mocks.mutate).toHaveBeenCalledWith({ workspaceId, enabled: true, acceptTerms: true }, expect.anything());
  });

  it("is read-only for members, without usage", () => {
    mocks.view = { ...on, canManage: false };
    render(<IntelligenceSettings workspaceId={workspaceId} canManage={false} />);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByText("On")).toBeTruthy();
    expect(screen.getByText("Only admins and the owner can change this.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Usage" })).toBeNull();
  });

  it("explains a server without a key, with no switch (NFR-3)", () => {
    mocks.view = { ...base, configured: false, state: { state: "not_configured", terms: "free" } };
    render(<IntelligenceSettings workspaceId={workspaceId} canManage />);
    expect(screen.getByText("AI isn't set up on this server. Everything else works as usual.")).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("shows the server's refusal in an alert", () => {
    mocks.view = on;
    mocks.error = { message: "Insufficient permissions for this action.", data: { code: "FORBIDDEN" } };
    render(<IntelligenceSettings workspaceId={workspaceId} canManage />);
    expect(screen.getByRole("alert").textContent).toBe("Only admins and the owner can change this.");
  });

  it("shows today's use, the last 14 days as a chart with a table, and the helpful share (FR-8)", () => {
    mocks.view = on;
    mocks.usage = { today: { requests: 62, limit: 200 }, days: [{ day: today, feature: "ASK", requests: 50 }, { day: today, feature: "CATCH_UP", requests: 12 }], helpfulShare: 0.75, ratings: 8 };
    render(<IntelligenceSettings workspaceId={workspaceId} canManage />);
    expect(screen.getByText("62 of 200 AI requests today")).toBeTruthy();
    expect(screen.getByRole("progressbar", { name: "AI requests today" }).getAttribute("aria-valuenow")).toBe("62");
    expect(screen.getByText("75% marked helpful (8 ratings)")).toBeTruthy();
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe("62 AI requests in the last 14 days, at most 62 on one day.");
    fireEvent.click(screen.getByRole("button", { name: "Table" }));
    const table = screen.getByRole("table", { name: "AI requests per day, last 14 days" });
    expect(within(table).getAllByRole("row")).toHaveLength(15);
  });

  it("says when there is no usage yet", () => {
    mocks.view = on;
    render(<IntelligenceSettings workspaceId={workspaceId} canManage />);
    expect(screen.getByText("No AI requests yet.")).toBeTruthy();
    expect(screen.getByText("No ratings yet.")).toBeTruthy();
  });
});

describe("intelligence settings helpers", () => {
  it("names the phase and who changed it", () => {
    expect(settingsPhase(base)).toBe("off");
    expect(settingsPhase(on)).toBe("on");
    expect(settingsPhase({ ...on, termsVersion: "free-2025-06" })).toBe("paused");
    expect(changedLine({ enabled: false, changedBy: null, changedAt: null })).toBe("Off. Nothing in this workspace is sent to an AI model.");
    expect(changedLine({ enabled: false, changedBy: null, changedAt: "2027-01-02T10:00:00.000Z" })).toMatch(/^Turned off by A former member on /);
  });

  it("fills every day of the window and totals per feature", () => {
    const now = new Date("2027-01-14T09:00:00.000Z");
    const rows = usageDays({ today: { requests: 3, limit: 200 }, helpfulShare: null, ratings: 0, days: [
      { day: "2027-01-14", feature: "ASK", requests: 2 }, { day: "2027-01-14", feature: "DRAFT", requests: 1 }, { day: "2027-01-01", feature: "ASK", requests: 4 }, { day: "2026-12-01", feature: "ASK", requests: 9 },
    ] }, 14, now);
    expect(rows).toHaveLength(14);
    expect(rows[0]!.day).toBe("2027-01-01");
    expect(rows[0]!.total).toBe(4);
    expect(rows[13]!).toMatchObject({ day: "2027-01-14", total: 3 });
    expect(featureTotals(rows).find((row) => row.feature === "ASK")!.requests).toBe(6);
    expect(todayLabel({ requests: 1, limit: 200 })).toBe("1 of 200 AI requests today");
    expect(helpfulLabel({ helpfulShare: 1, ratings: 1 })).toBe("100% marked helpful (1 rating)");
  });
});
