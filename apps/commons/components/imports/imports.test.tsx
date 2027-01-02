import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { chooseRowAction, openRowMenu, renderUi as render } from "@/components/ui/rowMenu.testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ImportJobView } from "@repo/validators/enterprise";

const mocks = vi.hoisted(() => {
  const action = () => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null as unknown });
  return {
    jobs: [] as unknown[],
    source: null as unknown,
    run: null as unknown,
    runner: { begin: vi.fn(), pause: vi.fn(), resume: vi.fn(async () => true), clear: vi.fn() },
    action,
    actions: {} as Record<"start" | "cancel" | "undo", ReturnType<typeof action>>,
  };
});

vi.mock("next/link", () => ({ default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a> }));
vi.mock("@/hooks/useTask", () => ({ useViewerId: () => "u1" }));
vi.mock("@/lib/trpc/api-client", () => ({ trpc: { pageLink: { pickTargets: { useQuery: () => ({ data: [{ kind: "page", id: "p1", title: "Handbook" }], isLoading: false, isError: false }) } } } }));
vi.mock("@/hooks/useImports", () => ({
  importError: (error: { message?: string } | null, fallback: string) => (error ? error.message ?? fallback : null),
  useImports: () => ({ data: mocks.jobs, error: null, isLoading: false, isFetching: false, refetch: vi.fn() }),
  useImportSource: () => ({ data: mocks.source }),
  useImportActions: () => mocks.actions,
  useImportRun: () => ({ run: mocks.run, ...mocks.runner }),
}));

import { ImportedFrom } from "./ImportedFrom";
import { ImportsPage } from "./ImportsPage";

const counts = (next: Partial<ImportJobView["expected"]> = {}) => ({ pages: 0, databases: 0, rows: 0, tasks: 0, ...next });
const day = new Date(new Date().getFullYear(), 0, 3, 12);
const job = (overrides: Partial<ImportJobView> = {}): ImportJobView => ({
  id: "j1", workspaceId: "w1", kind: "NOTION", name: "export.zip", status: "COMPLETED", parentPageId: null, expected: counts({ pages: 3 }), created: counts({ pages: 3 }),
  warnings: [], lastBatch: 1, createdBy: { id: "u1", label: "Ada" }, createdAt: day, completedAt: day, undoneAt: null, canUndo: true, ...overrides,
});
const pick = (name: string, content: string) => {
  const file = new File([content], name);
  // jsdom's File has no arrayBuffer.
  Object.defineProperty(file, "arrayBuffer", { value: async () => new TextEncoder().encode(content).buffer });
  fireEvent.change(screen.getByLabelText("Files to import"), { target: { files: [file] } });
};

beforeEach(() => {
  Object.assign(mocks, { jobs: [], source: null, run: null });
  mocks.actions = { start: mocks.action(), cancel: mocks.action(), undo: mocks.action() };
  for (const fn of Object.values(mocks.runner)) fn.mockClear();
});
afterEach(() => cleanup());

describe("ImportsPage (H7 FRD, F8)", () => {
  it("says what can be imported when nothing has been", () => {
    render(<ImportsPage workspaceId="w1" />);
    expect(screen.getByText("Nothing imported yet. Bring in Markdown, CSV or a Notion export.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "New import" })).toBeTruthy();
  });

  it("lists past imports, and asks before undoing one", async () => {
    mocks.jobs = [job({ warnings: ["1 image won’t be imported."] }), job({ id: "j2", name: "old.csv", kind: "CSV_TASKS", status: "UNDONE", canUndo: false, undoneAt: day })];
    render(<ImportsPage workspaceId="w1" />);
    const [, first, second] = within(screen.getByRole("table", { name: "Past imports" })).getAllByRole("row");
    expect(first!.textContent).toContain("Notion3 pages");
    expect(within(second!).getByText("Undone")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open: export.zip" }).getAttribute("href")).toBe("/workspace/w1/pages");
    const old = await openRowMenu("old.csv");
    expect(within(old).queryByRole("menuitem", { name: "Undo import" })).toBeNull();
    fireEvent.keyDown(old, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await chooseRowAction("export.zip", "View notes");
    const notes = await screen.findByRole("dialog", { name: "1 note about export.zip" });
    expect(within(notes).getByText("1 image won’t be imported.")).toBeTruthy();
    fireEvent.click(within(notes).getByRole("button", { name: "Close" }));
    await chooseRowAction("export.zip", "Undo import");
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Undo this import?" })).getByRole("button", { name: "Undo import" }));
    expect(mocks.actions.undo.mutate).toHaveBeenCalledWith({ jobId: "j1" }, expect.anything());
  });

  it("previews Markdown before anything is written, then starts", async () => {
    render(<ImportsPage workspaceId="w1" />);
    fireEvent.click(screen.getByRole("button", { name: "New import" }));
    expect((screen.getByRole("button", { name: "Import" }) as HTMLButtonElement).disabled).toBe(true);
    pick("plan.md", "# The plan\n\n![](map.png)");
    await screen.findByText("1 page");
    expect(screen.getByText("The plan")).toBeTruthy();
    expect(screen.getByText("1 image won’t be imported. Each is named where it was.")).toBeTruthy();
    expect(mocks.actions.start.mutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("radio", { name: "Under a page" }));
    fireEvent.click(screen.getByRole("button", { name: "Handbook" }));
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(mocks.actions.start.mutate).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: "w1", kind: "MARKDOWN", parentPageId: "p1", expected: counts({ pages: 1 }) }), expect.anything());
  });

  it("lets a CSV's columns be changed, or become task fields", async () => {
    render(<ImportsPage workspaceId="w1" />);
    fireEvent.click(screen.getByRole("button", { name: "New import" }));
    fireEvent.click(screen.getByRole("radio", { name: "CSV" }));
    pick("list.csv", "Name,Points\nA,1\nB,2");
    const type = await screen.findByRole("combobox", { name: "Type for Points" });
    expect((type as HTMLSelectElement).value).toBe("number");
    fireEvent.change(type, { target: { value: "text" } });
    expect((screen.getByRole("combobox", { name: "Type for Points" }) as HTMLSelectElement).value).toBe("text");
    fireEvent.click(screen.getByRole("radio", { name: "Into tasks" }));
    expect((screen.getByRole("combobox", { name: "Column for Title" }) as HTMLSelectElement).value).toBe("0");
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(mocks.actions.start.mutate).toHaveBeenCalledWith(expect.objectContaining({ kind: "CSV_TASKS", expected: counts({ tasks: 2 }) }), expect.anything());
  });

  it("says why a file can't be read", async () => {
    render(<ImportsPage workspaceId="w1" />);
    fireEvent.click(screen.getByRole("button", { name: "New import" }));
    fireEvent.click(screen.getByRole("radio", { name: "Notion" }));
    pick("export.zip", "nope");
    expect((await screen.findByRole("alert")).textContent).toBe("This zip can't be opened. Export it again and try once more.");
  });

  it("shows progress, and offers Resume for an unfinished import", async () => {
    mocks.jobs = [job({ status: "RUNNING", canUndo: false, expected: counts({ pages: 640 }), created: counts({ pages: 214 }) })];
    mocks.run = { jobId: "j1", state: "sending", error: null };
    const view = render(<ImportsPage workspaceId="w1" />);
    expect(screen.getByText("Creating 214 of 640 pages…")).toBeTruthy();
    expect(screen.getByRole("progressbar", { name: "Importing export.zip" }).getAttribute("aria-valuenow")).toBe("33");
    expect((screen.getByRole("button", { name: "New import" }) as HTMLButtonElement).disabled).toBe(true);
    mocks.run = null;
    mocks.runner.resume.mockResolvedValueOnce(false);
    view.rerender(<ImportsPage workspaceId="w1" />);
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(screen.getByText("This browser no longer has the files. Choose the same ones to go on.")).toBeTruthy());
  });

  it("cancels and keeps, or cancels and removes", () => {
    mocks.jobs = [job({ status: "RUNNING", canUndo: false, expected: counts({ pages: 9 }) })];
    mocks.actions.cancel.mutate.mockImplementation((_input, options) => options.onSuccess({ canUndo: true }));
    render(<ImportsPage workspaceId="w1" />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel import" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel and keep" }));
    expect(mocks.actions.undo.mutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel import" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel and remove" }));
    expect(mocks.actions.undo.mutate).toHaveBeenCalledWith({ jobId: "j1" }, expect.anything());
  });
});

describe("ImportedFrom (FR-54)", () => {
  it("names the source, person and day, or nothing", () => {
    const { container, rerender } = render(<ImportedFrom workspaceId="w1" target={{ pageId: "p1" }} />);
    expect(container.textContent).toBe("");
    mocks.source = { kind: "NOTION", by: "Ada", at: day };
    rerender(<ImportedFrom workspaceId="w1" target={{ taskId: "t1" }} />);
    expect(container.textContent).toBe("Imported from Notion by Ada on 3 Jan");
  });
});
