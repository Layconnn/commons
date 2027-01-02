import { Editor } from "@tiptap/core";
import { prosemirrorJSONToYXmlFragment } from "@tiptap/y-tiptap";
import { afterEach, describe, expect, it } from "vitest";
import * as Y from "yjs";

import {
  BLOCK_TYPES,
  docFromStored,
  fragmentToJson,
  getPageSchema,
  jsonToYXml,
  pageFragment,
  PageContentError,
  parsePageJson,
  schemaExtensions,
  stateFromJson,
  docToJson,
  withBlockIds,
  withFreshBlockIds,
  type PageJson,
} from "./schema";

// The shared page schema (knowledge TDD, test plan): every FR-13 block parses,
// jsonToYXml writes exactly what y-tiptap writes, BlockId fills and replaces
// ids, and the rules the schema alone cannot state hold.

const text = (value: string, marks?: PageJson["marks"]): PageJson => ({ type: "text", text: value, ...(marks ? { marks } : {}) });
const paragraph = (blockId: string, ...content: PageJson[]): PageJson => ({ type: "paragraph", attrs: { blockId }, content });

// One of everything in FR-13.
const everything: PageJson = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 2, blockId: "b-h" }, content: [text("Launch plan")] },
    paragraph("b-p",
      text("Ship "), text("bold", [{ type: "bold" }]), text(" "), text("code", [{ type: "code" }]), text(" "),
      text("link", [{ type: "link", attrs: { href: "https://example.com" } }]), text(" "), text("marked", [{ type: "highlight" }]),
      text(" by "), { type: "mention", attrs: { id: "user-1", label: "Ada" } },
      text(" see "), { type: "pageLink", attrs: { pageId: "page-2" } },
      { type: "decisionChip", attrs: { decisionId: "dec-1" } }, { type: "discussionChip", attrs: { discussionId: "disc-1" } },
      { type: "dateChip", attrs: { date: "2027-01-15" } },
    ),
    { type: "bulletList", attrs: { blockId: "b-ul" }, content: [{ type: "listItem", attrs: { blockId: "b-li" }, content: [paragraph("b-lip", text("One"))] }] },
    { type: "orderedList", attrs: { blockId: "b-ol", start: 1 }, content: [{ type: "listItem", attrs: { blockId: "b-li2" }, content: [paragraph("b-lip2", text("Two"))] }] },
    { type: "taskList", attrs: { blockId: "b-tl" }, content: [{ type: "taskItem", attrs: { blockId: "b-ti", checked: false, decisionId: "dec-1" }, content: [paragraph("b-tip", text("Do it"))] }] },
    { type: "blockquote", attrs: { blockId: "b-q" }, content: [paragraph("b-qp", text("Quote"))] },
    { type: "callout", attrs: { blockId: "b-c", emoji: "⚠️" }, content: [paragraph("b-cp", text("Careful"))] },
    { type: "codeBlock", attrs: { blockId: "b-code", language: "ts" }, content: [text("const a = 1;")] },
    { type: "horizontalRule", attrs: { blockId: "b-hr" } },
    { type: "table", attrs: { blockId: "b-t" }, content: [
      { type: "tableRow", content: [{ type: "tableHeader", content: [paragraph("b-th", text("Head"))] }] },
      { type: "tableRow", content: [{ type: "tableCell", content: [paragraph("b-td", text("Cell"))] }] },
    ] },
    { type: "details", attrs: { blockId: "b-d" }, content: [
      { type: "detailsSummary", content: [text("Summary")] },
      { type: "detailsContent", content: [paragraph("b-dp", text("Hidden"))] },
    ] },
    { type: "image", attrs: { blockId: "b-img", attachmentId: "att-1", alt: "A chart", caption: "Q4" } },
    { type: "fileBlock", attrs: { blockId: "b-file", attachmentId: "att-2" } },
    { type: "decisionEmbed", attrs: { blockId: "b-embed", decisionId: "dec-1" } },
    { type: "decisionDraft", attrs: { blockId: "b-draft" }, content: [text("We ship on Friday")] },
  ],
};

describe("page schema", () => {
  it("accepts every block and mark in FR-13", () => {
    expect(() => parsePageJson(everything)).not.toThrow();
  });

  it("gives every block type a blockId attribute", () => {
    const schema = getPageSchema();
    for (const type of BLOCK_TYPES) expect(schema.nodes[type]?.spec.attrs ?? {}).toHaveProperty("blockId");
  });

  it("refuses unknown nodes, links to other protocols and images from other sites", () => {
    expect(() => parsePageJson({ type: "doc", content: [{ type: "iframe" }] })).toThrow(PageContentError);
    const js = { type: "doc", content: [paragraph("b1", text("x", [{ type: "link", attrs: { href: "javascript:alert(1)" } }]))] };
    expect(() => parsePageJson(js)).toThrow(/http, https or mailto/);
    const pixel = { type: "doc", content: [{ type: "image", attrs: { src: "https://tracker.example/p.gif" } }] };
    expect(() => parsePageJson(pixel)).toThrow(/uploaded/);
    expect(() => parsePageJson({ type: "doc", content: [paragraph("b1", text("x", [{ type: "link", attrs: { href: "mailto:a@b.c" } }]))] })).not.toThrow();
  });

  it("allows an empty document", () => {
    expect(() => parsePageJson({ type: "doc", content: [] })).not.toThrow();
  });
});

describe("jsonToYXml", () => {
  it("writes the same Yjs content as y-tiptap", () => {
    const mine = new Y.Doc();
    const fragment = mine.getXmlFragment("default");
    fragment.insert(0, (everything.content ?? []).map(jsonToYXml));

    const theirs = new Y.Doc();
    prosemirrorJSONToYXmlFragment(getPageSchema(), everything, theirs.getXmlFragment("default"));

    expect(fragmentToJson(fragment)).toEqual(fragmentToJson(theirs.getXmlFragment("default")));
  });

  it("round trips through a state", () => {
    const state = stateFromJson(everything);
    const doc = new Y.Doc();
    Y.applyUpdate(doc, state);
    const json = docToJson(doc);
    expect(() => parsePageJson(json)).not.toThrow();
    expect(json.content).toHaveLength(everything.content!.length);
  });
});

describe("block ids", () => {
  it("withFreshBlockIds gives every block a new id", () => {
    const fresh = withFreshBlockIds(everything);
    const before: string[] = JSON.stringify(everything).match(/"blockId":"[^"]+"/g) ?? [];
    const after: string[] = JSON.stringify(fresh).match(/"blockId":"[^"]+"/g) ?? [];
    expect(after).toHaveLength(before.length);
    expect(after.some((id) => before.includes(id))).toBe(false);
  });

  it("withBlockIds fills missing ids and replaces repeats", () => {
    const json = withBlockIds({ type: "doc", content: [paragraph("same", text("a")), paragraph("same", text("b")), { type: "paragraph", content: [text("c")] }] });
    const ids = (json.content ?? []).map((node) => node.attrs?.blockId);
    expect(ids[0]).toBe("same");
    expect(new Set(ids).size).toBe(3);
    expect(ids.every((id) => typeof id === "string" && id.length > 0)).toBe(true);
  });

  describe("BlockId in the editor", () => {
    let editor: Editor | null = null;
    afterEach(() => editor?.destroy());

    it("assigns ids to new blocks and replaces duplicates after a paste", () => {
      editor = new Editor({ extensions: schemaExtensions, content: { type: "doc", content: [paragraph("keep", text("First"))] } });
      editor.commands.insertContentAt(editor.state.doc.content.size, [paragraph("keep", text("Pasted")), { type: "paragraph", content: [text("No id")] }]);
      const ids: string[] = [];
      editor.state.doc.forEach((node) => ids.push(node.attrs.blockId));
      expect(ids[0]).toBe("keep");
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.every(Boolean)).toBe(true);
    });

    it("gives a split block its own id", () => {
      editor = new Editor({ extensions: schemaExtensions, content: { type: "doc", content: [paragraph("one", text("Hello world"))] } });
      editor.commands.setTextSelection(6);
      editor.commands.splitBlock();
      const ids: string[] = [];
      editor.state.doc.forEach((node) => ids.push(node.attrs.blockId));
      expect(ids).toHaveLength(2);
      expect(ids[0]).toBe("one");
      expect(ids[1]).not.toBe("one");
      expect(ids[1]).toBeTruthy();
    });
  });
});

// The server's copy of a page is exactly its log: replaying stored updates
// must not run Yjs's formatting cleanup, whose deletes the server would keep
// to itself and compact into docState (FR-52, NFR-6).
describe("docFromStored", () => {
  const deletes = (doc: Y.Doc) => [...Y.createDeleteSetFromStructStore(doc.store).clients.entries()]
    .map(([client, items]) => [client, items.map((item) => [item.clock, item.len])]);

  it("replays a log without adding deletes of its own", () => {
    const ada = new Y.Doc();
    const sam = new Y.Doc();
    ada.clientID = 1;
    sam.clientID = 2;
    pageFragment(ada).insert(0, [jsonToYXml(paragraph("p", text("one two three")))]);
    const base = Y.encodeStateAsUpdate(ada);
    Y.applyUpdate(sam, base);
    const before = Y.encodeStateVector(ada);
    const run = (doc: Y.Doc) => (pageFragment(doc).get(0) as Y.XmlElement).get(0) as Y.XmlText;
    // Ada bolds "two" while Sam deletes " two ".
    run(ada).format(4, 3, { bold: {} });
    run(sam).delete(3, 5);
    const log = [base, Y.encodeStateAsUpdate(ada, before), Y.encodeStateAsUpdate(sam, before)];
    const merged = new Y.Doc();
    Y.applyUpdate(merged, Y.mergeUpdates(log));

    // Row by row, Yjs cleans up Ada's orphaned marker as a change of its own.
    const plain = new Y.Doc();
    for (const update of log) Y.applyUpdate(plain, update);
    expect(deletes(plain)).not.toEqual(deletes(merged));

    const stored = docFromStored(log[0], log.slice(1));
    expect(deletes(stored)).toEqual(deletes(merged));
    expect(docToJson(stored)).toEqual(docToJson(merged));
  });
});
