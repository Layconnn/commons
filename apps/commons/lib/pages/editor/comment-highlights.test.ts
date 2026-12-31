import { Editor } from "@tiptap/core";
import Collaboration from "@tiptap/extension-collaboration";
import { afterEach, describe, expect, it } from "vitest";
import * as Y from "yjs";

import { selectionAnchor, type ThreadAnchor } from "../anchors";
import { PAGE_FRAGMENT, pageFragment, schemaExtensions, writeJsonToFragment, type PageJson } from "../schema";
import { commentHighlights, commentStore, threadAt } from "./comment-highlights";

// Comment highlights in a collaborating editor (knowledge FRD, FR-34, FR-37):
// open threads are drawn over their text, follow edits arriving from another
// copy, detach when the text goes, and a click opens the thread.

const text = (value: string): PageJson => ({ type: "text", text: value });
const paragraph = (blockId: string, ...content: PageJson[]): PageJson => ({ type: "paragraph", attrs: { blockId }, content });

let editor: Editor | null = null;
let seq = 0;
afterEach(() => { editor?.destroy(); editor = null; });

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function setup() {
  seq += 1;
  const pageId = `page-${seq}`;
  const doc = new Y.Doc();
  writeJsonToFragment(pageFragment(doc), { type: "doc", content: [paragraph("b-1", text("We ship on Friday after the review.")), paragraph("b-2", text("Risks: the vendor may slip."))] });
  editor = new Editor({
    element: document.createElement("div"),
    extensions: [...schemaExtensions, Collaboration.configure({ document: doc, field: PAGE_FRAGMENT }), commentHighlights.configure({ pageId })],
  });
  await settle();
  return { pageId, doc, store: commentStore(pageId), editor };
}

// A thread on a phrase, made the way the formatting bar's "Comment" makes it.
function threadOn(current: Editor, phrase: string, id: string): ThreadAnchor {
  let from = -1;
  current.state.doc.descendants((node, pos) => {
    if (from >= 0 || !node.isText || !node.text) return from < 0;
    const offset = node.text.indexOf(phrase);
    if (offset >= 0) from = pos + offset;
    return false;
  });
  expect(from).toBeGreaterThanOrEqual(0);
  current.commands.setTextSelection({ from, to: from + phrase.length });
  const anchor = selectionAnchor(current.state)!;
  return { id, ...anchor };
}

const highlights = (current: Editor) => [...current.view.dom.querySelectorAll("[data-thread-id]")].map((element) => ({ id: element.getAttribute("data-thread-id"), text: element.textContent }));

describe("commentHighlights", () => {
  it("draws open threads over their text and reports where they are", async () => {
    const { store, editor: current } = await setup();
    const thread = threadOn(current, "the vendor may slip", "t1");
    expect(thread.anchorStart).toBeTruthy();
    expect(thread.blockId).toBe("b-2");
    store.setThreads([thread]);
    await settle();
    expect(highlights(current)).toEqual([{ id: "t1", text: "the vendor may slip" }]);
    expect(store.get().editor).toBe(true);
    expect(store.get().resolved.t1).toMatchObject({ status: "attached", reanchored: false });
    store.setThreads([]);
    await settle();
    expect(highlights(current)).toEqual([]);
  });

  it("follows edits from another copy and detaches when the text is deleted", async () => {
    const { store, doc, editor: current } = await setup();
    const thread = threadOn(current, "the vendor may slip", "t1");
    store.setThreads([thread]);
    await settle();
    // Another member types before and inside the range.
    const other = new Y.Doc();
    Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
    const risks = (pageFragment(other).get(1) as Y.XmlElement).get(0) as Y.XmlText;
    const before = Y.encodeStateVector(other);
    risks.insert(0, "Top ");
    risks.insert("Top Risks: the ".length, "main ");
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(other, before), "remote");
    await settle();
    expect(highlights(current)).toEqual([{ id: "t1", text: "the main vendor may slip" }]);
    // They delete the text: the thread is Detached.
    const again = Y.encodeStateVector(other);
    risks.delete("Top Risks: ".length, "the main vendor may slip".length);
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(other, again), "remote");
    await settle();
    expect(highlights(current)).toEqual([]);
    expect(store.get().resolved.t1).toEqual({ status: "detached" });
  });

  it("opens a thread when its highlight is clicked, and selects its text when the panel asks", async () => {
    const { store, editor: current } = await setup();
    const thread = threadOn(current, "ship on Friday", "t2");
    current.commands.setTextSelection(1);
    store.setThreads([thread]);
    await settle();
    const before = store.get().openRequest;
    const element = current.view.dom.querySelector("[data-thread-id='t2']")!;
    current.view.someProp("handleClick", (handler) => handler(current.view, 5, { target: element } as unknown as MouseEvent));
    expect(store.get().openRequest).toBe(before + 1);
    expect(store.get().activeId).toBe("t2");
    store.jumpTo("t2");
    await settle();
    const { from, to } = current.state.selection;
    expect(current.state.doc.textBetween(from, to)).toBe("ship on Friday");
    expect(threadAt(store.get().resolved, from)).toBe("t2");
  });

  it("stops reporting when the editor goes", async () => {
    const { store, editor: current } = await setup();
    current.destroy();
    editor = null;
    expect(store.get().editor).toBe(false);
    expect(store.get().resolved).toEqual({});
  });
});
