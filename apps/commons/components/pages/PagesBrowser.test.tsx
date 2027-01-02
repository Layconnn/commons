import { ChakraProvider } from "@chakra-ui/react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PageListItem } from "@repo/validators/page";
import { chooseRowAction, openRowMenu } from "@/components/ui/rowMenu.testing";
import { uiSystem } from "@/lib/ui-system";

const W = "c000000000000000000000001";
const mutation = () => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null });
const mocks = vi.hoisted(() => ({
  params: new URLSearchParams(),
  replace: vi.fn(),
  lists: [] as Array<{ filter: string; sort: string; query: string }>,
  items: [] as unknown[],
  actions: {} as Record<string, { mutate: ReturnType<typeof vi.fn> }>,
  save: vi.fn(),
  role: "MEMBER" as string,
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => mocks.params,
  usePathname: () => `/workspace/c000000000000000000000001/pages`,
  useRouter: () => ({ replace: mocks.replace, push: vi.fn() }),
}));
vi.mock("@/hooks/useWorkspace", () => ({ useWorkspaceDetail: () => ({ data: { name: "Platform", viewerRole: mocks.role } }) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/hooks/useSaved", async (original) => ({
  ...(await original<typeof import("@/hooks/useSaved")>()),
  useSavedIds: () => ({ data: { discussionIds: [], commentIds: [], decisionIds: [], pageIds: [] } }),
  useSetSaved: () => ({ mutate: mocks.save, isPending: false, error: null }),
}));
// Someone else's Locked page is read for what the viewer may do with it.
vi.mock("@/lib/trpc/api-client", () => ({ trpc: { useQueries: (ask: (t: unknown) => unknown[]) => ask({ page: { get: () => null } }).map(() => ({ data: undefined })) } }));
vi.mock("@/hooks/usePage", async (original) => ({
  ...(await original<typeof import("@/hooks/usePage")>()),
  usePageList: (_workspaceId: string, filter: string, sort: string, query: string) => {
    mocks.lists.push({ filter, sort, query });
    return { data: { pages: [{ items: mocks.items, nextCursor: null }] }, isLoading: false, error: null, hasNextPage: false };
  },
  usePageActions: () => mocks.actions,
}));

import { PagesBrowser } from "./PagesBrowser";

const item = (overrides: Partial<PageListItem>): PageListItem => ({
  id: "c000000000000000000000010", workspaceId: W, kind: "DOC", title: "Runbook", icon: "📘", access: "WORKSPACE", location: null,
  parentId: null, databaseId: null, owner: { id: "u1", label: "Ada" }, lastEditedAt: new Date(), lastEditedLabel: "Sam",
  createdAt: new Date(), isTemplate: false, archivedAt: null, archivedByLabel: null, verification: null, ...overrides,
});

const view = () => render(<ChakraProvider value={uiSystem}><PagesBrowser workspaceId={W} /></ChakraProvider>);

describe("PagesBrowser", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    mocks.params = new URLSearchParams();
    mocks.replace.mockReset();
    mocks.save.mockReset();
    mocks.role = "MEMBER";
    mocks.lists = [];
    mocks.actions = Object.fromEntries(["create", "update", "move", "trash", "restore", "purge"].map((name) => [name, mutation()]));
  });
  afterEach(cleanup);

  it("lists readable pages with location, owner, last edit, access and verification (FR-10)", () => {
    mocks.items = [
      item({}),
      item({ id: "c000000000000000000000011", title: "", icon: null, location: "Runbook", access: "LOCKED", owner: null,
        verification: { verifiedAt: new Date(), verifiedByLabel: "Ada", verifiedUntil: new Date("2027-04-03T00:00:00Z"), expired: false, editedSinceBy: 0 } }),
    ];
    view();
    expect(screen.getByRole("heading", { level: 1, name: "Pages" })).toBeTruthy();
    const table = screen.getByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(within(rows[0]!).getByRole("link", { name: "Runbook" }).getAttribute("href")).toBe(`/workspace/${W}/pages/c000000000000000000000010`);
    expect(rows[0]!.textContent).toContain("Ada");
    expect(rows[0]!.textContent).toContain("by Sam");
    expect(within(rows[1]!).getByRole("link", { name: "Untitled" })).toBeTruthy();
    expect(rows[1]!.textContent).toContain("Locked");
    expect(rows[1]!.textContent).toContain("Verified until 3 Apr 2027");
    expect(screen.getByRole("status").textContent).toBe("2 pages");
  });

  it("filters and sorts through the address bar, and searches titles", async () => {
    const user = userEvent.setup();
    mocks.items = [item({})];
    view();
    await user.click(screen.getByRole("button", { name: "Created by me" }));
    expect(mocks.replace).toHaveBeenLastCalledWith("/workspace/c000000000000000000000001/pages?filter=mine", { scroll: false });
    await user.selectOptions(screen.getByRole("combobox", { name: "Sort" }), "title");
    expect(mocks.replace).toHaveBeenLastCalledWith("/workspace/c000000000000000000000001/pages?sort=title", { scroll: false });
    await user.type(screen.getByRole("searchbox", { name: "Filter by title" }), "run");
    await vi.waitFor(() => expect(mocks.lists.at(-1)?.query).toBe("run"));
  });

  it("shows the trash with who trashed each page, Restore and Delete forever (F4)", async () => {
    const user = userEvent.setup();
    mocks.params = new URLSearchParams("filter=trash");
    mocks.items = [item({ archivedAt: new Date(), archivedByLabel: "Sam", location: "Specs" })];
    view();
    expect(mocks.lists.at(-1)?.filter).toBe("trash");
    const trash = screen.getByRole("table", { name: "Trash" });
    expect(within(trash).getByRole("columnheader", { name: "Trashed by" })).toBeTruthy();
    expect(trash.textContent).toContain("Sam");
    expect(trash.textContent).toContain("Specs");
    await user.click(within(trash).getByRole("button", { name: "Restore: Runbook" }));
    await user.click(within(screen.getByRole("dialog", { name: "Restore this page?" })).getByRole("button", { name: "Restore" }));
    expect(mocks.actions.restore!.mutate).toHaveBeenCalledWith({ pageId: "c000000000000000000000010" }, expect.anything());
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await chooseRowAction("Runbook", "Delete forever");
    await user.click(within(screen.getByRole("dialog", { name: "Delete forever?" })).getByRole("button", { name: "Delete forever" }));
    expect(mocks.actions.purge!.mutate).toHaveBeenCalledWith({ pageId: "c000000000000000000000010" }, expect.anything());
  });

  it("offers every action its viewer may take on a page, each with its own dialog", async () => {
    const user = userEvent.setup();
    mocks.items = [item({}), item({ id: "c000000000000000000000012", title: "Policy", access: "LOCKED", owner: { id: "u2", label: "Bo" } })];
    view();
    const names = within(await openRowMenu("Runbook")).getAllByRole("menuitem").map((entry) => entry.textContent?.trim());
    expect(names).toEqual(["Share", "View details", "Copy link", "Save for later", "Rename", "Move to…", "Save as template", "Export as Markdown", "Move to trash"]);
    await user.keyboard("{Escape}");
    await chooseRowAction("Runbook", "Rename");
    const title = within(screen.getByRole("dialog", { name: "Rename page" })).getByRole("textbox", { name: "Title" });
    await user.clear(title);
    await user.type(title, "Launch runbook{Enter}");
    expect(mocks.actions.update!.mutate).toHaveBeenCalledWith({ pageId: "c000000000000000000000010", title: "Launch runbook" }, expect.anything());
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await chooseRowAction("Runbook", "Move to trash");
    await user.click(within(screen.getByRole("dialog", { name: "Move to the trash?" })).getByRole("button", { name: "Move to trash" }));
    expect(mocks.actions.trash!.mutate).toHaveBeenCalledWith({ pageId: "c000000000000000000000010" }, expect.anything());
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await chooseRowAction("Runbook", "Save for later");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.save).toHaveBeenCalledWith({ workspaceId: W, pageId: "c000000000000000000000010", saved: true }, expect.anything());
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    // Someone else's Locked page: no change is offered.
    expect(within(await openRowMenu("Policy")).queryByRole("menuitem", { name: "Rename" })).toBeNull();
    expect(within(screen.getByRole("menu")).queryByRole("menuitem", { name: "Move to trash" })).toBeNull();
  });

  it("explains each empty filter, and creates a page for Cmd-K's New page", () => {
    mocks.items = [];
    mocks.params = new URLSearchParams("filter=needsReview&new=1");
    view();
    expect(screen.getByRole("heading", { name: "Nothing needs review" })).toBeTruthy();
    expect(mocks.actions.create!.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.actions.create!.mutate).toHaveBeenCalledWith({ workspaceId: W, private: false }, expect.anything());
  });
});
