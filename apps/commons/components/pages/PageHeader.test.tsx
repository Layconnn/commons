import { ChakraProvider } from "@chakra-ui/react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PageMeta } from "@repo/validators/page";
import { uiSystem } from "@/lib/ui-system";

const mutation = () => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null });
const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  actions: {} as Record<string, ReturnType<typeof mutation>>,
  savedSet: { mutate: vi.fn(), isPending: false },
  saved: { data: { discussionIds: [], commentIds: [], decisionIds: [], pageIds: [] as string[] } },
  me: { id: "c000000000000000000000002" },
}));
vi.mock("@/components/intelligence/draft/DraftDecisionAction", () => ({ DraftDecisionAction: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/hooks/usePage", () => ({ usePageActions: () => mocks.actions, usePageList: () => ({ data: undefined }) }));
vi.mock("@/hooks/useSaved", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useSaved")>()),
  useSavedIds: () => mocks.saved,
  useSetSaved: () => mocks.savedSet,
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: mocks.me }) }));
// "Imported from" has its own tests (components/imports).
vi.mock("@/hooks/useImports", () => ({ useImportSource: () => ({ data: null }) }));
vi.mock("@/components/teams/teamMentionItems", () => ({ useTeamMentionItems: () => [], teamMentionHint: () => "" }));
vi.mock("@/hooks/useMentionMembers", () => ({ useMentionMembers: () => ({ data: [] }) }));
// AI availability has its own tests (components/intelligence).
vi.mock("@/components/intelligence/useAiState", () => ({ useAiState: () => ({ data: undefined }) }));

import { PageHeader } from "./PageHeader";

const P = "c000000000000000000000010";
const page = (overrides: Partial<PageMeta> = {}): PageMeta => ({
  id: P, workspaceId: "c000000000000000000000001", kind: "DOC", title: "Runbook", icon: null, access: "WORKSPACE",
  parentId: null, databaseId: null, isTemplate: false, fromTemplate: null,
  createdBy: { id: mocks.me.id, label: "Ada" }, owner: { id: mocks.me.id, label: "Ada" }, editors: [],
  createdAt: new Date("2027-01-01T10:00:00Z"), lastEditedAt: null, lastEditedLabel: null, archivedAt: null, wordCount: 0, breadcrumbs: [],
  viewer: { canRead: true, canComment: true, canEdit: true, canManage: true, canTrash: true, canVerify: true },
  verification: null, counts: { children: 0, comments: 0, backlinks: 0, decisions: 0 }, ...overrides,
});

const view = (meta: PageMeta) => render(<ChakraProvider value={uiSystem}><PageHeader page={meta} workspaceName="Platform" /></ChakraProvider>);

describe("PageHeader", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    mocks.actions = Object.fromEntries(["create", "update", "move", "setAccess", "setEditors", "setOwner", "trash", "restore", "purge"].map((name) => [name, mutation()]));
    mocks.savedSet.mutate.mockReset();
    mocks.saved.data.pageIds = [];
  });
  afterEach(cleanup);

  it("lets an editor rename the page in place: one h1, saved on Enter with spaces tidied (FR-4)", async () => {
    view(page());
    const heading = screen.getByRole("heading", { level: 1 });
    const title = within(heading).getByRole("textbox", { name: "Page title" });
    expect(title.textContent).toBe("Runbook");
    title.focus();
    title.textContent = "  Incident   runbook ";
    fireEvent.input(title);
    fireEvent.keyDown(title, { key: "Enter" });
    fireEvent.blur(title);
    expect(mocks.actions.update!.mutate).toHaveBeenCalledWith({ pageId: P, title: "Incident runbook" }, expect.anything());
    expect(mocks.actions.update!.mutate).toHaveBeenCalledTimes(1);
  });

  it("shows readers a plain title, Untitled when empty, and Needs an owner when the owner left", () => {
    view(page({ title: "", owner: null, viewer: { canRead: true, canComment: true, canEdit: false, canManage: false, canTrash: false, canVerify: false } }));
    expect(screen.getByRole("heading", { level: 1, name: "Untitled" })).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Page title" })).toBeNull();
    expect(screen.getByText("Needs an owner")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add icon" })).toBeNull();
  });

  it("moves the page to the trash from the page menu and offers Undo (F4)", async () => {
    const user = userEvent.setup();
    view(page());
    await user.click(screen.getByRole("button", { name: "Page menu" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move to trash" }));
    expect(mocks.actions.trash!.mutate).toHaveBeenCalledWith({ pageId: P }, expect.anything());
    const [, options] = mocks.actions.trash!.mutate.mock.calls[0]!;
    act(() => { (options as { onSuccess: () => void }).onSuccess(); });
    expect(screen.getByRole("status").textContent).toContain("Moved to the trash.");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(mocks.actions.restore!.mutate).toHaveBeenCalledWith({ pageId: P }, expect.anything());
  });

  it("offers Export as Markdown to any reader, and Export as CSV on a database (FR-74)", async () => {
    const user = userEvent.setup();
    const reader = { canRead: true, canComment: true, canEdit: false, canManage: false, canTrash: false, canVerify: false };
    view(page({ viewer: reader }));
    await user.click(screen.getByRole("button", { name: "Page menu" }));
    const markdown = await screen.findByRole("menuitem", { name: "Export as Markdown" });
    // Ask about this page (H6 FR-25, FR-26).
    expect(screen.getByRole("menuitem", { name: "Ask about this page" }).getAttribute("href")).toMatch(/\/ask\?scope=page%3A/);
    expect(markdown.getAttribute("href")).toBe(`/api/pages/${P}/export?format=md`);
    expect(markdown.hasAttribute("download")).toBe(true);
    expect(screen.queryByRole("menuitem", { name: "Export as CSV" })).toBeNull();
    cleanup();

    view(page({ kind: "DATABASE", title: "Vendors" }));
    await user.click(screen.getByRole("button", { name: "Page menu" }));
    expect((await screen.findByRole("menuitem", { name: "Export as CSV" })).getAttribute("href")).toBe(`/api/pages/${P}/export?format=csv`);
    expect(screen.queryByRole("menuitem", { name: "Export as Markdown" })).toBeNull();
  });

  it("says a trashed page is in the trash, with Restore and Delete forever behind a confirmation (FR-8, FR-9)", async () => {
    const user = userEvent.setup();
    view(page({ archivedAt: new Date(), viewer: { canRead: true, canComment: true, canEdit: false, canManage: true, canTrash: true, canVerify: false } }));
    expect(screen.getAllByText(/In the trash/).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Restore" }));
    expect(mocks.actions.restore!.mutate).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Delete forever" }));
    const dialog = screen.getByRole("dialog", { name: "Delete forever?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete forever" }));
    expect(mocks.actions.purge!.mutate).toHaveBeenCalledWith({ pageId: P }, expect.anything());
  });

  it("saves the page to Saved and shows it as saved (FR-11)", async () => {
    const user = userEvent.setup();
    const { unmount } = view(page());
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.savedSet.mutate).toHaveBeenCalledWith({ workspaceId: "c000000000000000000000001", pageId: P, saved: true });
    unmount();
    mocks.saved.data.pageIds = [P];
    view(page());
    expect(screen.getByRole("button", { name: "Saved" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("opens Share and access: Private is only for the creator, with the access explanations (F3)", async () => {
    const user = userEvent.setup();
    view(page({ createdBy: { id: "c000000000000000000000009", label: "Sam" } }));
    await user.click(screen.getByRole("button", { name: "Share" }));
    const dialog = screen.getByRole("dialog", { name: "Share and access" });
    expect(within(dialog).getByText("everyone in Platform can read and edit.")).toBeTruthy();
    expect((within(dialog).getByRole("radio", { name: /^Private/ }) as HTMLInputElement).disabled).toBe(true);
    await user.click(within(dialog).getByRole("radio", { name: /^Locked/ }));
    expect(mocks.actions.setAccess!.mutate).toHaveBeenCalledWith({ pageId: P, access: "LOCKED" }, expect.anything());
  });
});
