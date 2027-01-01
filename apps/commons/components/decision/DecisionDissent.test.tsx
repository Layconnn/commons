import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  data: null as unknown,
  history: null as unknown,
  historyEnabled: [] as boolean[],
  listEnabled: [] as boolean[],
  record: vi.fn(), edit: vi.fn(), withdraw: vi.fn(),
  recordError: null as unknown,
}));

const mutation = (fn: ReturnType<typeof vi.fn>, error: unknown = null) => ({ mutate: fn, reset: vi.fn(), isPending: false, error });
vi.mock("@/hooks/useDissent", () => ({
  useDissent: (_w: string, _d: string, enabled: boolean) => { mocks.listEnabled.push(enabled); return { data: enabled ? mocks.data : undefined, error: null, isLoading: false, isFetching: false, refetch: vi.fn() }; },
  useDissentHistory: (_w: string, _d: string, _id: string, enabled: boolean) => { mocks.historyEnabled.push(enabled); return { data: enabled ? mocks.history : undefined, error: null, isLoading: false }; },
  useDissentActions: () => ({ record: mutation(mocks.record, mocks.recordError), edit: mutation(mocks.edit), withdraw: mutation(mocks.withdraw) }),
}));

import { DecisionDissent, dissentBodyProblem, dissentError } from "./DecisionDissent";

const ws = "c000000000000000000000001", decision = "c000000000000000000000002";
const note = (overrides: Record<string, unknown> = {}) => ({
  id: "c000000000000000000000010", authorId: "lee", authorLabel: "Lee", body: "We should have waited for the survey.",
  editCount: 0, edited: false, mine: false, createdAt: new Date("2026-12-20T09:00:00Z"), updatedAt: new Date("2026-12-20T09:00:00Z"), ...overrides,
});
const view = (overrides: Record<string, unknown> = {}) => ({
  status: "DECIDED", notes: [note()], viewer: { canRecord: true, mineId: null }, ...overrides,
});
const decided = { status: "DECIDED" as const };

describe("DecisionDissent", () => {
  beforeEach(() => {
    mocks.data = view(); mocks.history = null; mocks.historyEnabled = []; mocks.listEnabled = []; mocks.recordError = null;
    mocks.record.mockReset(); mocks.edit.mockReset(); mocks.withdraw.mockReset();
  });
  afterEach(() => cleanup());

  it("shows nothing on a proposal and does not load notes", () => {
    const { container } = render(<DecisionDissent workspaceId={ws} decisionId={decision} record={{ status: "PROPOSED" }} />);
    expect(container.textContent).toBe("");
    expect(mocks.listEnabled.every((enabled) => !enabled)).toBe(true);
  });

  it("lists notes with their author and date", () => {
    render(<DecisionDissent workspaceId={ws} decisionId={decision} record={decided} />);
    expect(screen.getByRole("heading", { name: "Lee objected" })).toBeTruthy();
    const items = within(screen.getByRole("list", { name: "Dissent notes" })).getAllByRole("listitem");
    expect(items[0]!.textContent).toContain("Lee");
    expect(items[0]!.textContent).toContain("We should have waited for the survey.");
    expect(items[0]!.querySelector("time")).toBeTruthy();
    // Someone else's note has no edit or withdraw.
    expect(screen.queryByRole("button", { name: "Edit your dissent" })).toBeNull();
  });

  it("records dissent after checking the reason is at least 10 characters", () => {
    mocks.data = view({ notes: [] });
    render(<DecisionDissent workspaceId={ws} decisionId={decision} record={decided} />);
    expect(screen.getByText(/Nobody has recorded dissent/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Record dissent" }));
    const reason = screen.getByLabelText("Why do you disagree?");
    fireEvent.change(reason, { target: { value: "Too soon" } });
    fireEvent.submit(reason.closest("form")!);
    expect(mocks.record).not.toHaveBeenCalled();
    expect(screen.getByText("Say why in at least 10 characters.")).toBeTruthy();
    expect(reason.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(reason, { target: { value: "  The survey was not finished.  " } });
    fireEvent.submit(reason.closest("form")!);
    expect(mocks.record).toHaveBeenCalledWith({ workspaceId: ws, decisionId: decision, body: "The survey was not finished." }, expect.anything());
  });

  it("shows the server's words when a second note is refused", () => {
    mocks.data = view({ notes: [] });
    mocks.recordError = { data: { code: "CONFLICT" }, message: "You've already recorded dissent here. Edit it instead." };
    render(<DecisionDissent workspaceId={ws} decisionId={decision} record={decided} />);
    fireEvent.click(screen.getByRole("button", { name: "Record dissent" }));
    expect(screen.getByText("You've already recorded dissent here. Edit it instead.")).toBeTruthy();
  });

  it("lets the author edit and withdraw their own note", () => {
    mocks.data = view({ notes: [note({ mine: true })], viewer: { canRecord: false, mineId: note().id } });
    render(<DecisionDissent workspaceId={ws} decisionId={decision} record={{ status: "SUPERSEDED" }} />);
    expect(screen.queryByRole("button", { name: "Record dissent" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit your dissent" }));
    const field = screen.getByLabelText("Edit your dissent") as HTMLTextAreaElement;
    expect(field.value).toBe("We should have waited for the survey.");
    fireEvent.change(field, { target: { value: "We should have waited for the full survey." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.edit).toHaveBeenCalledWith({ workspaceId: ws, decisionId: decision, dissentId: note().id, body: "We should have waited for the full survey." }, expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.click(screen.getByRole("button", { name: "Withdraw your dissent" }));
    const dialog = screen.getByRole("dialog", { name: "Withdraw your dissent?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Withdraw dissent" }));
    expect(mocks.withdraw).toHaveBeenCalledWith({ workspaceId: ws, decisionId: decision, dissentId: note().id }, expect.anything());
  });

  it("marks an edited note and loads its earlier versions only when opened", () => {
    mocks.data = view({ notes: [note({ edited: true, editCount: 1 })] });
    mocks.history = { dissentId: note().id, authorLabel: "Lee", current: { body: "x", updatedAt: new Date() }, earlier: [{ id: "r1", body: "We should wait.", createdAt: new Date("2026-12-21T09:00:00Z") }] };
    render(<DecisionDissent workspaceId={ws} decisionId={decision} record={decided} />);
    expect(mocks.historyEnabled.every((enabled) => !enabled)).toBe(true);
    const summary = screen.getByText(/Edited · earlier version/);
    const details = summary.closest("details")!;
    details.open = true;
    fireEvent(details, new Event("toggle"));
    expect(within(screen.getByRole("list", { name: "Earlier versions" })).getByText("We should wait.")).toBeTruthy();
  });
});

describe("dissent wording", () => {
  it("checks the length of a note", () => {
    expect(dissentBodyProblem("   ")).toBe("Say why you disagree.");
    expect(dissentBodyProblem("Too soon")).toBe("Say why in at least 10 characters.");
    expect(dissentBodyProblem("Long enough reason")).toBeNull();
  });

  it("explains errors without losing the draft", () => {
    expect(dissentError({ data: { code: "CONFLICT" }, message: "Use a review to disagree before it's finalized." }, "x")).toBe("Use a review to disagree before it's finalized.");
    expect(dissentError({ data: { code: "FORBIDDEN" } }, "x")).toMatch(/Your draft is still here/);
    expect(dissentError(null, "x")).toBeNull();
  });
});
