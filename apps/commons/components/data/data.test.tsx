import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { renderUi as render } from "@/components/ui/rowMenu.testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DataControlsView, ExportView } from "@repo/validators/enterprise";

// The Data page (H7 FRD, F11; FR-70 to FR-75): periods only the owner
// changes, a question before a shorter one, the banner while its notice runs,
// and exports from waiting to ready.

type Mutation = { mutate: ReturnType<typeof vi.fn>; reset: ReturnType<typeof vi.fn>; isPending: boolean; error: null | { message: string; data?: { code: string } } };
const mocks = vi.hoisted(() => {
  const mutation = () => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null }) as Mutation;
  return { query: { data: undefined as unknown, error: null as unknown, isFetching: false, refetch: vi.fn() }, messages: mutation(), audit: mutation(), start: mutation() };
});

vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({ dataControls: { get: { setData: vi.fn(), invalidate: vi.fn() } } }),
    dataControls: {
      get: { useQuery: () => mocks.query },
      setMessageRetention: { useMutation: () => mocks.messages },
      setAuditRetention: { useMutation: () => mocks.audit },
      startExport: { useMutation: () => mocks.start },
    },
  },
}));

import { DataPage } from "./DataPage";
import { sizeLabel } from "./ExportsTable";

const view = (overrides: Partial<DataControlsView> = {}): DataControlsView => ({
  workspaceId: "w1", messageRetentionDays: null, retentionStartsAt: null, retentionRunAt: null, auditRetentionDays: 365,
  storageConfigured: true, canManage: true, canExport: true, exports: [], ...overrides,
});
const entry = (overrides: Partial<ExportView> = {}): ExportView => ({
  id: "e1", kind: "WORKSPACE", status: "READY", requestedBy: { id: "u1", label: "Olu Owner" }, sizeBytes: 3_400_000, error: null,
  createdAt: new Date("2027-01-03T10:00:00Z"), completedAt: new Date("2027-01-03T10:05:00Z"), expiresAt: new Date("2027-01-10T12:00:00Z"), ...overrides,
});
const show = (data: DataControlsView) => { mocks.query.data = data; return render(<DataPage workspaceId="w1" />); };
const keep = () => screen.getByRole("combobox", { name: "Keep messages" }) as HTMLSelectElement;
const save = () => screen.getByRole("button", { name: "Save message retention" });

describe("the Data page", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-03T12:00:00Z") });
    Object.assign(mocks.query, { data: undefined, error: null });
    for (const mutation of [mocks.messages, mocks.audit, mocks.start]) { mutation.mutate.mockReset(); mutation.error = null; mutation.isPending = false; }
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it("asks before a shorter message period, and saves it", () => {
    show(view());
    expect(within(keep()).getAllByRole("option").map((option) => option.textContent)).toEqual(["Forever", "2 years", "1 year", "90 days", "30 days"]);
    expect(save().hasAttribute("disabled")).toBe(true);
    fireEvent.change(keep(), { target: { value: "90" } });
    fireEvent.click(save());
    expect(mocks.messages.mutate).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "Keep messages for 90 days?" });
    expect(dialog.textContent).toContain("Messages older than 90 days will be deleted for everyone");
    fireEvent.click(within(dialog).getByRole("button", { name: "Change retention" }));
    expect(mocks.messages.mutate).toHaveBeenCalledWith({ workspaceId: "w1", days: 90 }, expect.any(Object));
    act(() => mocks.messages.mutate.mock.calls[0]![1].onSuccess());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Message retention saved.")).toBeTruthy();
  });

  it("saves a longer period at once, and forever as no period", () => {
    show(view({ messageRetentionDays: 90 }));
    fireEvent.change(keep(), { target: { value: "forever" } });
    fireEvent.click(save());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.messages.mutate).toHaveBeenCalledWith({ workspaceId: "w1", days: null }, expect.any(Object));
  });

  it("asks before keeping audit events for less time", () => {
    show(view({ auditRetentionDays: 730 }));
    fireEvent.change(screen.getByRole("combobox", { name: "Keep audit events" }), { target: { value: "365" } });
    fireEvent.click(screen.getByRole("button", { name: "Save audit event retention" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Keep audit events for 1 year?" })).getByRole("button", { name: "Change retention" }));
    expect(mocks.audit.mutate).toHaveBeenCalledWith({ workspaceId: "w1", days: 365 }, expect.any(Object));
  });

  it("keeps an unsaved choice when someone else's change arrives", () => {
    const { rerender } = show(view());
    fireEvent.change(keep(), { target: { value: "365" } });
    mocks.query.data = view({ auditRetentionDays: 730 });
    rerender(<DataPage workspaceId="w1" />);
    expect(keep().value).toBe("365");
  });

  it("warns while the notice runs, and not after", () => {
    const { rerender } = show(view({ messageRetentionDays: 90, retentionStartsAt: new Date("2027-01-10T12:00:00Z") }));
    expect(screen.getByText(/Messages older than 90 days will be deleted from/).textContent).toBe("Messages older than 90 days will be deleted from January 10. Decisions, discussions, pages and tasks are never deleted by retention.");
    mocks.query.data = view({ messageRetentionDays: 90, retentionStartsAt: new Date("2027-01-02T12:00:00Z") });
    rerender(<DataPage workspaceId="w1" />);
    expect(screen.queryByText(/will be deleted from/)).toBeNull();
  });

  it("ends the notice on a page opened before its date, when the change arrives after it", () => {
    vi.useFakeTimers({ now: new Date("2027-01-03T12:00:00Z") });
    const { rerender } = show(view({ messageRetentionDays: 90, retentionStartsAt: new Date("2027-01-10T12:00:00Z") }));
    vi.setSystemTime(new Date("2027-01-03T13:00:00Z"));
    mocks.query.data = view({ messageRetentionDays: 90, retentionStartsAt: new Date("2027-01-03T12:30:00Z") });
    rerender(<DataPage workspaceId="w1" />);
    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.queryByText(/will be deleted from/)).toBeNull();
  });

  it("ends the notice by itself when its date comes", () => {
    vi.useFakeTimers({ now: new Date("2027-01-03T12:00:00Z") });
    show(view({ messageRetentionDays: 90, retentionStartsAt: new Date("2027-01-03T12:10:00Z") }));
    expect(screen.getByText(/will be deleted from/)).toBeTruthy();
    act(() => { vi.advanceTimersByTime(10 * 60 * 1000); });
    expect(screen.queryByText(/will be deleted from/)).toBeNull();
  });

  it("shows the periods without controls to someone who only exports", () => {
    show(view({ canManage: false, messageRetentionDays: 30 }));
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByText("Only the workspace owner can change these.")).toBeTruthy();
    expect(screen.getByText("30 days")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start export" })).toBeTruthy();
  });

  it("starts an export, and lists them with what can be done", () => {
    const { rerender } = show(view());
    fireEvent.click(screen.getByRole("button", { name: "Start export" }));
    expect(mocks.start.mutate).toHaveBeenCalledWith({ workspaceId: "w1" });
    mocks.query.data = view({ exports: [entry({ id: "e2", status: "BUILDING", sizeBytes: null, expiresAt: null }), entry(), entry({ id: "e0", status: "FAILED", sizeBytes: null, error: "The export could not be prepared. Start it again." })] });
    rerender(<DataPage workspaceId="w1" />);
    expect(screen.getByText("Preparing your export. We'll notify you when it's ready.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start export" }).hasAttribute("disabled")).toBe(true);
    const [building, ready, failed] = within(screen.getByRole("table", { name: "Exports" })).getAllByRole("row").slice(1);
    expect(within(building!).queryByRole("link")).toBeNull();
    expect(ready!.textContent).toContain("3.2 MBJanuary 10");
    expect(within(ready!).getByRole("link", { name: /^Download: Export from/ }).getAttribute("href")).toBe("/api/exports/e1");
    fireEvent.click(within(failed!).getByRole("button", { name: /^View details/ }));
    expect(screen.getByRole("dialog").textContent).toContain("The export could not be prepared. Start it again.");
  });

  it("says so without file storage (FR-75)", () => {
    show(view({ storageConfigured: false }));
    expect(screen.getByText("Workspace export needs file storage, which isn’t set up on this server.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start export" })).toBeNull();
  });

  it("explains a refusal", () => {
    mocks.start.error = { message: "A workspace can be exported 3 times a day. Try again tomorrow.", data: { code: "CONFLICT" } };
    show(view());
    expect(screen.getByRole("alert").textContent).toBe("A workspace can be exported 3 times a day. Try again tomorrow.");
  });

  it("writes sizes people can read", () => {
    expect([10, 2_048, 1_572_864].map(sizeLabel)).toEqual(["1 KB", "2 KB", "1.5 MB"]);
  });
});
