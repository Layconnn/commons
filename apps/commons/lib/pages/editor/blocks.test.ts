import { Editor, type JSONContent } from "@tiptap/core";
import { DOMParser as PMDOMParser } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getPageSchema, schemaExtensions } from "../schema";
import { blockLink, blockText, currentBlock, deleteBlockTr, duplicateBlockTr, findBlock, moveBlockTr, turnInto } from "./blocks";
import { BlockKeymap, MOVE_COPY } from "./keymap";

// Block actions and keys (knowledge FRD, FR-14, FR-16): moves keep block ids
// and say so, duplicates get new ids, Turn into, Markdown shortcuts, and
// pasted HTML parsed through the schema only.

const p = (blockId: string, text: string): JSONContent => ({ type: "paragraph", attrs: { blockId }, content: [{ type: "text", text }] });
const doc = (...content: JSONContent[]): JSONContent => ({ type: "doc", content });

const json = (editor: Editor) => editor.getJSON() as JSONContent;

let editors: Editor[] = [];
afterEach(() => { for (const editor of editors) editor.destroy(); editors = []; });

function makeEditor(content: JSONContent, announce = vi.fn()) {
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: [...schemaExtensions, BlockKeymap.configure({ announce, openBlockMenu: vi.fn() })],
    content,
  });
  editors.push(editor);
  return editor;
}

const texts = (editor: Editor) => json(editor).content!.map((node) => (node.content ?? []).map((child) => child.text ?? "").join(""));
const ids = (editor: Editor) => json(editor).content!.map((node) => node.attrs?.blockId as string);

function cursorIn(editor: Editor, blockId: string, offset = 1) {
  const block = findBlock(editor.state.doc, blockId)!;
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, block.pos + offset)));
}

function press(editor: Editor, key: string, modifiers: { altKey?: boolean; shiftKey?: boolean } = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers });
  editor.view.someProp("handleKeyDown", (handler) => handler(editor.view, event));
}

function typeText(editor: Editor, text: string) {
  for (const char of text) {
    const { from, to } = editor.state.selection;
    const handled = editor.view.someProp("handleTextInput", (handler) => handler(editor.view, from, to, char, () => editor.state.tr.insertText(char, from, to)));
    if (!handled) editor.view.dispatch(editor.state.tr.insertText(char, from, to));
  }
}

describe("block moves", () => {
  it("swaps the block with its neighbours, keeps its id and the cursor, and stops at the edges", () => {
    const editor = makeEditor(doc(p("ba", "Alpha"), p("bb", "Beta"), p("bc", "Gamma")));
    cursorIn(editor, "bb", 3);
    editor.view.dispatch(moveBlockTr(editor.state, currentBlock(editor.state)!, -1)!);
    expect(texts(editor)).toEqual(["Beta", "Alpha", "Gamma"]);
    expect(ids(editor)).toEqual(["bb", "ba", "bc"]);
    expect(currentBlock(editor.state)!.node.attrs.blockId).toBe("bb");
    expect(moveBlockTr(editor.state, currentBlock(editor.state)!, -1)).toBeNull();
    editor.view.dispatch(moveBlockTr(editor.state, currentBlock(editor.state)!, 1)!);
    editor.view.dispatch(moveBlockTr(editor.state, currentBlock(editor.state)!, 1)!);
    expect(texts(editor)).toEqual(["Alpha", "Gamma", "Beta"]);
    expect(moveBlockTr(editor.state, currentBlock(editor.state)!, 1)).toBeNull();
  });

  it("moves a list item within its list", () => {
    const editor = makeEditor(doc({
      type: "bulletList", attrs: { blockId: "bl" },
      content: [
        { type: "listItem", attrs: { blockId: "i1" }, content: [p("p1", "one")] },
        { type: "listItem", attrs: { blockId: "i2" }, content: [p("p2", "two")] },
      ],
    }));
    cursorIn(editor, "p2");
    expect(currentBlock(editor.state)!.node.attrs.blockId).toBe("i2");
    editor.view.dispatch(moveBlockTr(editor.state, currentBlock(editor.state)!, -1)!);
    const items = json(editor).content![0]!.content!.map((item) => item.attrs?.blockId);
    expect(items).toEqual(["i2", "i1"]);
  });

  it("moves a list's only item by moving the list", () => {
    const editor = makeEditor(doc(p("ba", "Alpha"), {
      type: "taskList", attrs: { blockId: "tl" },
      content: [{ type: "taskItem", attrs: { blockId: "t1", checked: false }, content: [p("pt", "todo")] }],
    }));
    cursorIn(editor, "pt");
    editor.view.dispatch(moveBlockTr(editor.state, currentBlock(editor.state)!, -1)!);
    expect(ids(editor).slice(0, 2)).toEqual(["tl", "ba"]);
    expect(currentBlock(editor.state)!.node.attrs.blockId).toBe("t1");
  });

  it("Alt+Shift+Up and Down move the current block and announce it", () => {
    const announce = vi.fn();
    const editor = makeEditor(doc(p("ba", "Alpha"), p("bb", "Beta")), announce);
    cursorIn(editor, "ba");
    press(editor, "ArrowDown", { altKey: true, shiftKey: true });
    expect(texts(editor)).toEqual(["Beta", "Alpha"]);
    expect(announce).toHaveBeenLastCalledWith(MOVE_COPY.down);
    press(editor, "ArrowDown", { altKey: true, shiftKey: true });
    expect(announce).toHaveBeenLastCalledWith(MOVE_COPY.bottom);
    press(editor, "ArrowUp", { altKey: true, shiftKey: true });
    expect(texts(editor)).toEqual(["Alpha", "Beta"]);
    expect(announce).toHaveBeenLastCalledWith(MOVE_COPY.up);
  });
});

describe("duplicate, delete and turn into", () => {
  it("duplicates with a new block id right after the block", () => {
    const editor = makeEditor(doc(p("ba", "Alpha"), p("bb", "Beta")));
    editor.view.dispatch(duplicateBlockTr(editor.state, findBlock(editor.state.doc, "ba")!));
    expect(texts(editor)).toEqual(["Alpha", "Alpha", "Beta"]);
    const [first, copy] = ids(editor);
    expect(first).toBe("ba");
    expect(copy).toMatch(/^b[a-z0-9]{11}$/);
  });

  it("deletes a block, and the last block becomes an empty paragraph", () => {
    const editor = makeEditor(doc(p("ba", "Alpha"), p("bb", "Beta")));
    editor.view.dispatch(deleteBlockTr(editor.state, findBlock(editor.state.doc, "ba")!));
    expect(texts(editor)).toEqual(["Beta"]);
    editor.view.dispatch(deleteBlockTr(editor.state, findBlock(editor.state.doc, "bb")!));
    expect(json(editor).content).toHaveLength(1);
    expect(editor.isEmpty).toBe(true);
  });

  it("turns a paragraph into a heading, a list and back", () => {
    const editor = makeEditor(doc(p("ba", "Alpha")));
    turnInto(editor, findBlock(editor.state.doc, "ba")!, "heading:2");
    expect(json(editor).content![0]).toMatchObject({ type: "heading", attrs: { level: 2 } });
    turnInto(editor, currentBlock(editor.state)!, "taskList");
    expect(json(editor).content![0]!.type).toBe("taskList");
    turnInto(editor, currentBlock(editor.state)!, "paragraph");
    expect(json(editor).content![0]!.type).toBe("paragraph");
    // StarterKit's trailing node may keep an empty paragraph after a list.
    expect(texts(editor)[0]).toBe("Alpha");
  });

  it("reads a block's text with mentions and builds block links", () => {
    const node = getPageSchema().nodeFromJSON({ type: "paragraph", content: [{ type: "text", text: "Ask " }, { type: "mention", attrs: { id: "u1", label: "Ada" } }] });
    expect(blockText(node)).toBe("Ask @Ada");
    expect(blockLink("https://commons.test", "w1", "p1", "b1")).toBe("https://commons.test/workspace/w1/pages/p1#b-b1");
  });
});

describe("Markdown shortcuts (F5)", () => {
  const cases: [string, string, Record<string, unknown>?][] = [
    ["# ", "heading", { level: 1 }],
    ["## ", "heading", { level: 2 }],
    ["### ", "heading", { level: 3 }],
    ["- ", "bulletList"],
    ["1. ", "orderedList"],
    ["[ ] ", "taskList"],
    ["> ", "blockquote"],
    ["``` ", "codeBlock"],
  ];
  for (const [input, type, attrs] of cases) {
    it(`"${input.trim()}" starts a ${type}`, () => {
      const editor = makeEditor(doc({ type: "paragraph", attrs: { blockId: "bx" } }));
      editor.commands.focus("start");
      typeText(editor, input);
      const first = json(editor).content![0]!;
      expect(first.type).toBe(type);
      if (attrs) expect(first.attrs).toMatchObject(attrs);
    });
  }

  it("inline marks: **bold**, `code` and ==highlight==", () => {
    const editor = makeEditor(doc({ type: "paragraph", attrs: { blockId: "bx" } }));
    editor.commands.focus("start");
    typeText(editor, "**bold** `code` ==mark== ");
    const marks = json(editor).content![0]!.content!.filter((node) => node.marks).map((node) => [node.text, node.marks![0]!.type]);
    expect(marks).toEqual([["bold", "bold"], ["code", "code"], ["mark", "highlight"]]);
  });
});

describe("pasted HTML (FR-14)", () => {
  it("keeps supported structure and drops scripts, styles, handlers and unsafe links", () => {
    const html = `<h2 style="color:red" onclick="steal()">Title</h2><script>alert(1)</script><style>p{}</style>
      <p>Text <b>bold</b> <a href="javascript:alert(1)">bad</a> <a href="https://ok.test">good</a></p><iframe src="https://evil.test"></iframe>`;
    const container = document.createElement("div");
    container.innerHTML = html;
    const parsed = PMDOMParser.fromSchema(getPageSchema()).parse(container);
    const json = JSON.stringify(parsed.toJSON());
    expect(json).not.toMatch(/script|alert|steal|onclick|style|iframe|evil/);
    expect(parsed.firstChild!.type.name).toBe("heading");
    const links: string[] = [];
    parsed.descendants((node) => { for (const mark of node.marks) if (mark.type.name === "link") links.push(mark.attrs.href as string); });
    expect(links).toEqual(["https://ok.test"]);
  });
});

describe("block link highlight (FR-22)", () => {
  it("decorates the linked block, keeps it through edits elsewhere, and clears", async () => {
    const { Extension } = await import("@tiptap/core");
    const { blockFlashKey, blockFlashPlugin } = await import("./blocks");
    const editor = new Editor({
      element: document.createElement("div"),
      extensions: [...schemaExtensions, Extension.create({ name: "flash", addProseMirrorPlugins: () => [blockFlashPlugin()] })],
      content: doc(p("ba", "One"), p("bb", "Two")),
    });
    editors.push(editor);
    const flashed = () => Array.from(editor.view.dom.querySelectorAll(".page-block-flash")).map((element) => element.getAttribute("data-block-id"));
    editor.view.dispatch(editor.state.tr.setMeta(blockFlashKey, "bb"));
    expect(flashed()).toEqual(["bb"]);
    editor.view.dispatch(editor.state.tr.insertText("Zero ", 1));
    expect(flashed()).toEqual(["bb"]);
    editor.view.dispatch(editor.state.tr.setMeta(blockFlashKey, null));
    expect(flashed()).toEqual([]);
  });
});
