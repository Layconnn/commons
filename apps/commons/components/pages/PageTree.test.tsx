import { ChakraProvider } from "@chakra-ui/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PageTreeNode } from "@repo/validators/page";
import { uiSystem } from "@/lib/ui-system";

const W = "c000000000000000000000001";
const mocks = vi.hoisted(() => ({ push: vi.fn(), children: undefined as unknown }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/hooks/usePage", () => ({
  usePageChildren: (_pageId: string, enabled: boolean) => ({ data: enabled ? mocks.children : undefined }),
  usePageActions: () => ({ create: { mutate: vi.fn(), isPending: false, error: null } }),
}));

import { dropPlace, moveForDrop, PageTree, type PageTreeProps } from "./PageTree";

const node = (id: string, title: string, extra: Partial<PageTreeNode> = {}): PageTreeNode => ({
  id, title, icon: null, kind: "DOC", access: "WORKSPACE", parentId: null, position: "5", hasChildren: false, verified: false, needsReview: false, ...extra,
});

const runbook = node("c000000000000000000000010", "Runbook", { hasChildren: true, children: [node("c000000000000000000000011", "On call", { parentId: "c000000000000000000000010" })] });
const specs = node("c000000000000000000000012", "Specs", { hasChildren: true });
const empty = node("c000000000000000000000013", "", { icon: "📌" });

function view(props: Partial<PageTreeProps> = {}) {
  const all: PageTreeProps = {
    workspaceId: W, label: "Pages", nodes: [runbook, specs, empty], expanded: new Set(), activePageId: null,
    onToggle: vi.fn(), onMove: vi.fn(), onMoveTo: vi.fn(), onTrash: vi.fn(), ...props,
  };
  render(<ChakraProvider value={uiSystem}><PageTree {...all} /></ChakraProvider>);
  return all;
}

const item = (name: string) => screen.getByRole("treeitem", { name });

describe("dropPlace and moveForDrop (FR-3)", () => {
  it("reorders on the top and bottom quarters and nests in the middle", () => {
    expect(dropPlace(2, 32)).toBe("before");
    expect(dropPlace(16, 32)).toBe("inside");
    expect(dropPlace(30, 32)).toBe("after");
    expect(dropPlace(5, 0)).toBe("inside");
  });

  it("turns a drop into a move, and refuses a drop on itself or into a database", () => {
    const target = { id: "t", parentId: "p", kind: "DOC" as const };
    expect(moveForDrop("d", target, "inside")).toEqual({ pageId: "d", parentId: "t" });
    expect(moveForDrop("d", target, "before")).toEqual({ pageId: "d", parentId: "p", beforeId: "t" });
    expect(moveForDrop("d", target, "after")).toEqual({ pageId: "d", parentId: "p", afterId: "t" });
    expect(moveForDrop("t", target, "after")).toBeNull();
    expect(moveForDrop("d", { ...target, kind: "DATABASE" }, "inside")).toBeNull();
  });
});

describe("PageTree", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    mocks.push.mockReset();
    mocks.children = undefined;
  });
  afterEach(cleanup);

  it("follows the ARIA tree pattern: levels, positions, expand state, one tab stop and Untitled", () => {
    view({ expanded: new Set([runbook.id]), activePageId: "c000000000000000000000011" });
    expect(screen.getByRole("tree", { name: "Pages" })).toBeTruthy();
    const top = item("Runbook");
    expect(top.getAttribute("aria-level")).toBe("1");
    expect(top.getAttribute("aria-expanded")).toBe("true");
    expect(top.getAttribute("aria-posinset")).toBe("1");
    expect(top.getAttribute("aria-setsize")).toBe("3");
    const child = item("On call");
    expect(child.getAttribute("aria-level")).toBe("2");
    expect(child.getAttribute("aria-selected")).toBe("true");
    expect(item("Specs").getAttribute("aria-expanded")).toBe("false");
    expect(item("Untitled").hasAttribute("aria-expanded")).toBe(false);
    expect(screen.getAllByRole("treeitem").filter((element) => element.tabIndex === 0)).toHaveLength(1);
    expect(screen.getByRole("link", { name: /On call/ }).getAttribute("href")).toBe(`/workspace/${W}/pages/c000000000000000000000011`);
  });

  it("moves focus with the arrows, Home and End; Right expands, Left goes to the parent, Enter opens", () => {
    const props = view({ expanded: new Set([runbook.id]) });
    const top = item("Runbook");
    top.focus();
    fireEvent.keyDown(top, { key: "ArrowDown" });
    expect(document.activeElement).toBe(item("On call"));
    fireEvent.keyDown(item("On call"), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(top);
    fireEvent.keyDown(top, { key: "End" });
    expect(document.activeElement).toBe(item("Untitled"));
    fireEvent.keyDown(item("Untitled"), { key: "Home" });
    expect(document.activeElement).toBe(top);
    fireEvent.keyDown(top, { key: "ArrowLeft" });
    expect(props.onToggle).toHaveBeenCalledWith(runbook.id, false);
    const collapsed = item("Specs");
    collapsed.focus();
    fireEvent.keyDown(collapsed, { key: "ArrowRight" });
    expect(props.onToggle).toHaveBeenCalledWith(specs.id, true);
    fireEvent.keyDown(collapsed, { key: "Enter" });
    expect(mocks.push).toHaveBeenCalledWith(`/workspace/${W}/pages/${specs.id}`);
  });

  it("loads children past the first levels when a page is expanded", () => {
    mocks.children = [node("c000000000000000000000014", "API", { parentId: specs.id })];
    view({ expanded: new Set([specs.id]) });
    expect(item("API").getAttribute("aria-level")).toBe("2");
  });

  it("turns a drop on a row's middle into a nesting move", () => {
    const props = view();
    const row = item("Specs").firstElementChild as HTMLElement;
    row.getBoundingClientRect = () => ({ top: 0, height: 32, bottom: 32, left: 0, right: 100, width: 100, x: 0, y: 0, toJSON: () => ({}) });
    const data = new Map<string, string>([["application/x-commons-page", runbook.id]]);
    const dataTransfer = { types: [...data.keys()], getData: (type: string) => data.get(type) ?? "", setData: vi.fn(), dropEffect: "move", effectAllowed: "move" };
    fireEvent.dragOver(row, { dataTransfer, clientY: 16 });
    fireEvent.drop(row, { dataTransfer, clientY: 16 });
    expect(props.onMove).toHaveBeenCalledWith({ pageId: runbook.id, parentId: specs.id });
  });
});
