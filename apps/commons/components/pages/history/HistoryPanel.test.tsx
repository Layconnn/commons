import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import type { PageMeta } from "@repo/validators/page";
import type { VersionDiff, VersionItem } from "@repo/validators/page-history";

// The history panel and button (knowledge FRD, F10; FR-39 to FR-42).

const mocks = vi.hoisted(() => ({
  versions: [] as unknown[],
  nextPage: false,
  loading: false,
  content: null as unknown,
  diff: null as unknown,
  diffEnabled: [] as boolean[],
  name: vi.fn(),
  restore: vi.fn(),
  fetchNextPage: vi.fn(),
}));

vi.mock("@/hooks/usePageHistory", () => ({
  usePageVersions: () => ({
    data: mocks.loading ? undefined : { pages: [{ items: mocks.versions, nextCursor: null }] },
    isLoading: mocks.loading, error: null, isFetching: false,
    hasNextPage: mocks.nextPage, isFetchingNextPage: false, fetchNextPage: mocks.fetchNextPage, refetch: vi.fn(),
  }),
  usePageVersion: () => ({ data: mocks.content, isLoading: false, error: null, isFetching: false, refetch: vi.fn() }),
  usePageVersionDiff: (_pageId: string, _versionId: string, enabled: boolean) => {
    mocks.diffEnabled.push(enabled);
    return { data: enabled ? mocks.diff : undefined, isLoading: false, error: null, isFetching: false, refetch: vi.fn() };
  },
  usePageHistoryActions: () => ({
    name: { mutate: mocks.name, isPending: false },
    restore: { mutate: mocks.restore, isPending: false },
  }),
}));

import { PagePanelContext, type PagePanel } from "@/components/pages/SidePanel";

import { HistoryButton } from "./HistoryButton";
import { HistoryPanel } from "./HistoryPanel";

const viewer = { canRead: true, canComment: true, canEdit: true, canManage: false, canTrash: true, canVerify: false };
const page = (overrides: Partial<PageMeta> = {}): PageMeta => ({
  id: "cpage00000000000000000001", workspaceId: "cws0000000000000000000001", kind: "DOC", title: "Launch plan", icon: null, access: "WORKSPACE",
  parentId: null, databaseId: null, isTemplate: false, fromTemplate: null, createdBy: { id: "u1", label: "Ada" }, owner: null, editors: [],
  createdAt: new Date(), lastEditedAt: null, lastEditedLabel: null, archivedAt: null, wordCount: 3, breadcrumbs: [], viewer,
  verification: null, counts: { children: 0, comments: 0, backlinks: 0, decisions: 0 }, ...overrides,
});

const item = (overrides: Partial<VersionItem>): VersionItem => ({
  id: `v${Math.random().toString(36).slice(2, 10)}`, kind: "AUTO", name: null, title: "Launch plan",
  createdAt: new Date("2027-01-02T10:30:00Z"), createdByLabel: "Commons", editors: ["Ada", "Sam"], ...overrides,
});

const content = (value: string) => ({ type: "doc", content: [{ type: "paragraph", attrs: { blockId: "a" }, content: [{ type: "text", text: value }] }] });

describe("HistoryPanel", () => {
  beforeEach(() => {
    mocks.versions = []; mocks.nextPage = false; mocks.loading = false; mocks.content = null; mocks.diff = null; mocks.diffEnabled = [];
    mocks.name.mockReset(); mocks.restore.mockReset(); mocks.fetchNextPage.mockReset();
  });
  afterEach(() => cleanup());

  it("renders nothing while closed", () => {
    const { container } = render(<HistoryPanel page={page()} open={false} onClose={() => undefined} />);
    expect(container.innerHTML).toBe("");
  });

  it("shows the empty state copy", () => {
    render(<HistoryPanel page={page()} open onClose={() => undefined} />);
    expect(screen.getByText("No versions yet. Versions are kept as the page is edited.")).toBeTruthy();
  });

  it("lists versions newest first with authors, names and labels", () => {
    mocks.versions = [
      item({ kind: "RESTORE", createdByLabel: "Ada", editors: ["Ada"] }),
      item({ kind: "BEFORE_RESTORE", createdByLabel: "Ada", editors: ["Sam"] }),
      item({ kind: "NAMED", name: "Sent for review", createdByLabel: "Ada", editors: [] }),
      item({ editors: ["Ada", "Sam"] }),
    ];
    mocks.nextPage = true;
    render(<HistoryPanel page={page()} open onClose={() => undefined} />);
    const list = screen.getByRole("list", { name: "Versions" });
    const rows = within(list).getAllByRole("button");
    expect(rows).toHaveLength(4);
    expect(rows[0]!.textContent).toContain("Restored");
    expect(rows[0]!.textContent).toContain("Restored by Ada");
    expect(rows[1]!.textContent).toContain("Before restore");
    expect(rows[2]!.textContent).toContain("Sent for review");
    expect(rows[2]!.textContent).toContain("Saved by Ada");
    expect(rows[3]!.textContent).toContain("Ada and Sam");
    fireEvent.click(screen.getByRole("button", { name: "Show older versions" }));
    expect(mocks.fetchNextPage).toHaveBeenCalled();
  });

  it("saves a named version, refusing an empty name", () => {
    mocks.name.mockImplementation((_input, options) => options.onSuccess({ name: "Sent for review" }));
    render(<HistoryPanel page={page()} open onClose={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Save version" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert").textContent).toBe("Name the version.");
    expect(mocks.name).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("textbox", { name: "Version name" }), { target: { value: "  Sent for review " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.name).toHaveBeenCalledWith({ pageId: "cpage00000000000000000001", name: "Sent for review" }, expect.anything());
    expect(screen.getByRole("status").textContent).toBe("Saved the version “Sent for review”.");
  });

  it("shows a server refusal when saving", () => {
    mocks.name.mockImplementation((_input, options) => options.onError(new Error("You can only read this page.")));
    render(<HistoryPanel page={page()} open onClose={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Save version" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Version name" }), { target: { value: "Draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert").textContent).toBe("You can only read this page.");
  });

  it("hides saving and restoring from readers", () => {
    mocks.versions = [item({})];
    mocks.content = { ...item({}), content: content("Hello") };
    render(<HistoryPanel page={page({ viewer: { ...viewer, canEdit: false } })} open onClose={() => undefined} />);
    expect(screen.queryByRole("button", { name: "Save version" })).toBeNull();
    fireEvent.click(within(screen.getByRole("list", { name: "Versions" })).getByRole("button"));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Hello")).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Restore this version" })).toBeNull();
  });

  it("opens a version read-only, compares it with the current page, and restores it after confirming", () => {
    const version = item({ kind: "NAMED", name: "Sent for review", title: "Launch" });
    mocks.versions = [version];
    mocks.content = { ...version, content: content("Ship on Friday") };
    mocks.diff = {
      versionId: version.id,
      blocks: [{ blockId: "a", change: "changed", type: "paragraph", before: "Ship on Friday", after: "Ship on Monday", words: [{ type: "same", text: "Ship on " }, { type: "removed", text: "Friday" }, { type: "added", text: "Monday" }] }],
      counts: { added: 0, removed: 0, changed: 1 },
    } satisfies VersionDiff;
    const onClose = vi.fn();
    mocks.restore.mockImplementation((_input, options) => options.onSuccess({ seq: 9 }));
    render(<HistoryPanel page={page()} open onClose={onClose} />);
    fireEvent.click(within(screen.getByRole("list", { name: "Versions" })).getByRole("button"));

    const dialog = screen.getByRole("dialog", { name: "Sent for review" });
    expect(within(dialog).getByText("Ship on Friday")).toBeTruthy();
    expect(mocks.diffEnabled.at(-1)).toBe(false);

    fireEvent.click(within(dialog).getByRole("button", { name: "Compare with current" }));
    expect(mocks.diffEnabled.at(-1)).toBe(true);
    const changes = within(dialog).getByRole("list", { name: "Changed blocks" });
    // Marked in words, not colour alone.
    expect(within(changes).getAllByText("Changed")).toHaveLength(2);
    expect(within(changes).getByText("Title")).toBeTruthy();
    expect([...changes.querySelectorAll("del")].map((node) => node.textContent)).toContain("removed: Friday");
    expect([...changes.querySelectorAll("ins")].map((node) => node.textContent)).toContain("added: Monday");
    expect(within(dialog).getByText("From this version to the current page: 1 changed, title changed.")).toBeTruthy();

    // Escape inside the dialog closes the dialog, not the panel.
    fireEvent.keyDown(within(dialog).getByRole("button", { name: "Compare with current" }), { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(within(screen.getByRole("list", { name: "Versions" })).getByRole("button"));
    const again = screen.getByRole("dialog", { name: "Sent for review" });
    fireEvent.click(within(again).getByRole("button", { name: "Restore this version" }));
    expect(within(again).getByText(/kept as a “Before restore” version first/)).toBeTruthy();
    fireEvent.click(within(again).getByRole("button", { name: "Restore" }));
    expect(mocks.restore).toHaveBeenCalledWith({ pageId: "cpage00000000000000000001", versionId: version.id }, expect.anything());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Restored. The page as it was is kept as “Before restore”.");
  });
});

describe("HistoryButton", () => {
  afterEach(() => cleanup());

  it("opens the panel, and closes it when it is the open one", () => {
    const onOpen = vi.fn();
    const close = vi.fn();
    const renderWith = (panel: PagePanel | null) => render(<PagePanelContext.Provider value={{ panel, open: () => undefined, close }}>
      <HistoryButton page={page()} onOpen={onOpen} />
    </PagePanelContext.Provider>);
    const { unmount } = renderWith(null);
    const button = screen.getByRole("button", { name: "History" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalled();
    unmount();
    renderWith("history");
    const open = screen.getByRole("button", { name: "History" });
    expect(open.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(open);
    expect(close).toHaveBeenCalled();
  });
});
