import { ChakraProvider } from "@chakra-ui/react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PageTree } from "@repo/validators/page";
import { uiSystem } from "@/lib/ui-system";

const W = "c000000000000000000000001";
const mocks = vi.hoisted(() => ({
  pathname: "/workspace/c000000000000000000000001",
  tree: { data: undefined as PageTree | undefined, isLoading: false, error: null as unknown },
  expandedIds: [] as string[][],
}));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname, useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/hooks/usePage", () => ({
  usePageTree: (workspaceId: string | undefined, expandedIds: string[]) => { mocks.expandedIds.push(expandedIds); return workspaceId ? mocks.tree : { data: undefined, isLoading: false, error: null }; },
  usePageChildren: () => ({ data: undefined }),
  usePageList: () => ({ data: undefined }),
  usePageActions: () => new Proxy({}, { get: () => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null }) }),
}));

import { PagesNav } from "./PagesNav";

const node = (id: string, title: string, access: "WORKSPACE" | "PRIVATE" = "WORKSPACE") => ({
  id, title, icon: null, kind: "DOC" as const, access, parentId: null, position: "5", hasChildren: false, verified: false, needsReview: false, children: [],
});

const view = (props: Partial<Parameters<typeof PagesNav>[0]> = {}) =>
  render(<ChakraProvider value={uiSystem}><PagesNav workspaceId={W} {...props} /></ChakraProvider>);

describe("PagesNav", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    window.localStorage.clear();
    mocks.expandedIds = [];
    mocks.tree = { data: undefined, isLoading: false, error: null };
  });
  afterEach(() => { cleanup(); mocks.pathname = `/workspace/${W}`; });

  it("shows the workspace's pages and the member's private pages as two trees, with New page and All pages (F1, F2)", () => {
    mocks.tree = { data: { workspace: [node("c000000000000000000000010", "Runbook")], private: [node("c000000000000000000000011", "Drafts", "PRIVATE")] }, isLoading: false, error: null };
    mocks.pathname = `/workspace/${W}/pages/c000000000000000000000010`;
    view();
    const pages = screen.getByRole("tree", { name: "Pages" });
    expect(within(pages).getByRole("treeitem", { name: "Runbook" }).getAttribute("aria-selected")).toBe("true");
    expect(within(screen.getByRole("tree", { name: "Private pages" })).getByRole("treeitem", { name: "Drafts" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "New page" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "New private page" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "All pages" }).getAttribute("href")).toBe(`/workspace/${W}/pages`);
  });

  it("says what pages are for when there are none", () => {
    mocks.tree = { data: { workspace: [], private: [] }, isLoading: false, error: null };
    view();
    expect(screen.getByText("No pages yet. Create one for a proposal, a runbook or meeting notes.")).toBeTruthy();
    expect(screen.queryByRole("tree")).toBeNull();
  });

  it("asks the tree for the pages expanded on this device", () => {
    window.localStorage.setItem(`commons.pages.expanded.${W}`, JSON.stringify(["c000000000000000000000010", "not an id"]));
    mocks.tree = { data: { workspace: [], private: [] }, isLoading: false, error: null };
    view();
    expect(mocks.expandedIds.at(-1)).toEqual(["c000000000000000000000010"]);
  });

  it("collapsed: one icon link to the pages browser; stays out of the way when the tree fails", () => {
    view({ collapsed: true });
    expect(screen.getByRole("link", { name: "Pages" }).getAttribute("href")).toBe(`/workspace/${W}/pages`);
    cleanup();
    mocks.tree = { data: undefined, isLoading: false, error: new Error("no") };
    const { container } = view();
    expect(container.textContent).toBe("");
  });
});
