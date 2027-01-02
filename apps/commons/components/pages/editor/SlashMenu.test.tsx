import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SuggestionHub } from "@/lib/pages/editor/suggestions";
import { SlashMenu, slashOptions } from "./SlashMenu";

// The block menu (knowledge FRD, FR-15; NFR-4): a listbox the editor points
// at with aria-activedescendant; Up, Down, Enter, Tab and Escape.

afterEach(cleanup);

function open(hub: SuggestionHub, query: string) {
  const dom = document.createElement("div");
  document.body.appendChild(dom);
  const command = vi.fn();
  const editor = { view: { dom } } as unknown as Editor;
  act(() => hub.open("slash", { editor, query, range: { from: 1, to: 2 }, clientRect: () => new DOMRect(40, 100, 0, 20), command }));
  return { dom, command };
}

const key = (hub: SuggestionHub, name: string) => {
  let handled = false;
  act(() => { handled = hub.keyDown(new KeyboardEvent("keydown", { key: name })); });
  return handled;
};

const context = { workspaceId: "w", pageId: "p", pickFile: vi.fn() };

describe("SlashMenu", () => {
  it("is a named listbox grouped while browsing, and leaves out uploads when they are off", () => {
    const hub = new SuggestionHub();
    render(<SlashMenu hub={hub} context={context} uploads={false} />);
    open(hub, "");
    const list = screen.getByRole("listbox", { name: "Blocks" });
    expect(list).toBeTruthy();
    expect(screen.getByText("Basic")).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Image/ })).toBeNull();
    expect(slashOptions("", true).some((item) => item.id === "image")).toBe(true);
  });

  it("moves with the arrows, tells the editor the active option, and inserts with Enter", () => {
    const hub = new SuggestionHub();
    render(<SlashMenu hub={hub} context={context} uploads />);
    const { dom, command } = open(hub, "head");
    const options = screen.getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([expect.stringContaining("Heading 1"), expect.stringContaining("Heading 2"), expect.stringContaining("Heading 3")]);
    expect(dom.getAttribute("aria-controls")).toBe(screen.getByRole("listbox").id);
    expect(dom.getAttribute("aria-activedescendant")).toBe(options[0]!.id);
    expect(options[0]!.getAttribute("aria-selected")).toBe("true");

    expect(key(hub, "ArrowDown")).toBe(true);
    expect(dom.getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[1]!.id);
    key(hub, "ArrowUp");
    key(hub, "ArrowUp");
    expect(dom.getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[2]!.id);

    expect(key(hub, "Enter")).toBe(true);
    expect(command).toHaveBeenCalledTimes(1);
    expect(typeof command.mock.calls[0]![0].run).toBe("function");
  });

  it("starts again at the top for a new query, chooses with Tab and a click, and closes on Escape", () => {
    const hub = new SuggestionHub();
    render(<SlashMenu hub={hub} context={context} uploads />);
    const first = open(hub, "list");
    key(hub, "ArrowDown");
    const second = open(hub, "quo");
    expect(second.dom.getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[0]!.id);
    key(hub, "Tab");
    expect(second.command).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getAllByRole("option")[0]!);
    expect(second.command).toHaveBeenCalledTimes(2);
    expect(key(hub, "Escape")).toBe(true);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(second.dom.hasAttribute("aria-activedescendant")).toBe(false);
    expect(first.command).not.toHaveBeenCalled();
  });

  it("says when nothing matches", () => {
    const hub = new SuggestionHub();
    render(<SlashMenu hub={hub} context={context} uploads />);
    open(hub, "zzzz");
    expect(screen.getByRole("status").textContent).toBe("No matches");
    expect(key(hub, "Enter")).toBe(false);
  });
});
