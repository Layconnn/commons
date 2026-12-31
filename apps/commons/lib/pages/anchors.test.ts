import { initProseMirrorDoc } from "@tiptap/y-tiptap";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";

import { anchorRange, blockAnchor, blockIdAt, decodeRelative, findQuote, quoteOf, resolveAnchor, type AnchorBinding, type ThreadAnchor } from "./anchors";
import { getPageSchema, pageFragment, writeJsonToFragment, type PageJson } from "./schema";

// Comment anchors (knowledge TDD, test plan: FR-34 to FR-38, lib/pages/anchors.test.ts):
// ranges follow edits before, after and inside them, also when they arrive
// from another copy; deleting the text detaches the thread; text brought back
// as new text (a restored version) re-anchors it by its quote.

const text = (value: string, marks?: PageJson["marks"]): PageJson => ({ type: "text", text: value, ...(marks ? { marks } : {}) });
const paragraph = (blockId: string, ...content: PageJson[]): PageJson => ({ type: "paragraph", attrs: { blockId }, content });

const page: PageJson = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 2, blockId: "b-h" }, content: [text("Launch plan")] },
    paragraph("b-1", text("We ship on "), text("Friday", [{ type: "bold" }]), text(" after the review.")),
    paragraph("b-2", text("Risks: the vendor may slip.")),
    { type: "image", attrs: { blockId: "b-img", attachmentId: "att-1", alt: "Diagram" } },
  ],
};

function newCopy(json: PageJson = page) {
  const doc = new Y.Doc();
  writeJsonToFragment(pageFragment(doc), json);
  return doc;
}

// What an editor bound to this document sees: the ProseMirror doc and the mapping.
function view(doc: Y.Doc) {
  const type = pageFragment(doc);
  const { doc: pm, mapping } = initProseMirrorDoc(type, getPageSchema());
  const binding: AnchorBinding = { doc, type, mapping };
  return { pm, binding };
}

function textRange(pm: ReturnType<typeof view>["pm"], wanted: string) {
  const found = findQuote(pm, wanted, null);
  if (!found) throw new Error(`"${wanted}" not in the page`);
  return found;
}

// A thread on a phrase, as the formatting bar's "Comment" makes it.
function threadOn(doc: Y.Doc, phrase: string): ThreadAnchor {
  const { pm, binding } = view(doc);
  const { from, to } = textRange(pm, phrase);
  return { id: "t-1", blockId: blockIdAt(pm, from), quote: quoteOf(pm, from, to), ...anchorRange(binding, from, to) };
}

function highlighted(doc: Y.Doc, thread: ThreadAnchor) {
  const { pm, binding } = view(doc);
  const resolved = resolveAnchor(pm, binding, thread);
  return resolved.status === "attached" ? { text: quoteOf(pm, resolved.from, resolved.to), reanchored: resolved.reanchored } : "detached";
}

// The XmlText of a paragraph, for edits made the way Yjs makes them.
const blockText = (doc: Y.Doc, index: number, child = 0) => (pageFragment(doc).get(index) as Y.XmlElement).get(child) as Y.XmlText;

describe("comment anchors", () => {
  it("stores the quote, the block and two relative positions", () => {
    const doc = newCopy();
    const thread = threadOn(doc, "ship on Friday");
    expect(thread.quote).toBe("ship on Friday");
    expect(thread.blockId).toBe("b-1");
    expect(decodeRelative(thread.anchorStart)).not.toBeNull();
    expect(decodeRelative(thread.anchorEnd)).not.toBeNull();
    expect(highlighted(doc, thread)).toEqual({ text: "ship on Friday", reanchored: false });
  });

  it("follows edits before, inside and after the range", () => {
    const doc = newCopy();
    const thread = threadOn(doc, "ship on Friday");
    blockText(doc, 1).insert(0, "Plan: ");
    expect(highlighted(doc, thread)).toEqual({ text: "ship on Friday", reanchored: false });
    blockText(doc, 1).insert("Plan: We ship ".length, "early ");
    expect(highlighted(doc, thread)).toEqual({ text: "ship early on Friday", reanchored: false });
    blockText(doc, 1).insert(blockText(doc, 1).length, " Then we rest.");
    expect(highlighted(doc, thread)).toEqual({ text: "ship early on Friday", reanchored: false });
  });

  it("follows concurrent edits from another copy, in any order", () => {
    const ada = newCopy();
    const sam = new Y.Doc();
    Y.applyUpdate(sam, Y.encodeStateAsUpdate(ada));
    const thread = threadOn(ada, "the vendor may slip");
    // Sam edits before and inside the range while Ada edits after it.
    const samBefore = Y.encodeStateVector(sam);
    blockText(sam, 2).insert(0, "Big ");
    blockText(sam, 2).insert("Big Risks: the ".length, "main ");
    const adaBefore = Y.encodeStateVector(ada);
    blockText(ada, 2).insert(blockText(ada, 2).length, " Watch it.");
    const fromSam = Y.encodeStateAsUpdate(sam, samBefore);
    const fromAda = Y.encodeStateAsUpdate(ada, adaBefore);
    Y.applyUpdate(ada, fromSam);
    Y.applyUpdate(sam, fromAda);
    expect(highlighted(ada, thread)).toEqual({ text: "the main vendor may slip", reanchored: false });
    expect(highlighted(sam, thread)).toEqual({ text: "the main vendor may slip", reanchored: false });
  });

  it("detaches when the text is deleted, keeping the quote", () => {
    const doc = newCopy();
    const thread = threadOn(doc, "the vendor may slip");
    const risks = blockText(doc, 2);
    risks.delete("Risks: ".length, "the vendor may slip".length);
    expect(highlighted(doc, thread)).toBe("detached");
    expect(thread.quote).toBe("the vendor may slip");
  });

  it("detaches when the whole block is deleted", () => {
    const doc = newCopy();
    const thread = threadOn(doc, "the vendor may slip");
    pageFragment(doc).delete(2, 1);
    expect(highlighted(doc, thread)).toBe("detached");
  });

  it("re-anchors by its quote when a restore brings the text back as new text", () => {
    const doc = newCopy();
    const thread = threadOn(doc, "the vendor may slip");
    // A restore replaces the content: every block is new text.
    writeJsonToFragment(pageFragment(doc), { ...page, content: [paragraph("b-9", text("Notes")), ...(page.content ?? []).slice(1)] });
    expect(highlighted(doc, thread)).toEqual({ text: "the vendor may slip", reanchored: true });
  });

  it("prefers the quote in its own block over an earlier copy elsewhere", () => {
    const json: PageJson = { type: "doc", content: [paragraph("b-a", text("Ship it now.")), paragraph("b-b", text("Then ship it now."))] };
    const { pm } = view(newCopy(json));
    const inB = findQuote(pm, "ship it now", "b-b");
    const anywhere = findQuote(pm, "ship it now", "b-missing");
    expect(inB && quoteOf(pm, inB.from, inB.to)).toBe("ship it now");
    expect(inB && blockIdAt(pm, inB.from)).toBe("b-b");
    // A missing block falls back to the whole page: the only lowercase copy is in b-b.
    expect(anywhere && blockIdAt(pm, anywhere.from)).toBe("b-b");
    expect(findQuote(pm, "not here", "b-a")).toBeNull();
    expect(blockIdAt(pm, findQuote(pm, "Ship it now", null)!.from)).toBe("b-a");
  });

  it("covers a commented block while it exists, and quotes across blocks", () => {
    const doc = newCopy();
    const { pm, binding } = view(doc);
    const block = blockAnchor(pm, "b-2");
    expect(block).toEqual({ blockId: "b-2", quote: "Risks: the vendor may slip.", anchorStart: null, anchorEnd: null });
    const thread: ThreadAnchor = { id: "t-2", ...block!, blockId: "b-2" };
    expect(highlighted(doc, thread)).toEqual({ text: "Risks: the vendor may slip.", reanchored: false });
    const image = resolveAnchor(pm, binding, { id: "t-3", blockId: "b-img", quote: "", anchorStart: null, anchorEnd: null });
    expect(image).toMatchObject({ status: "attached", whole: true });
    const across = textRange(pm, "review.");
    const risks = textRange(pm, "Risks");
    expect(quoteOf(pm, across.from, risks.to)).toBe("review.\nRisks");
    pageFragment(doc).delete(2, 1);
    expect(highlighted(doc, { ...thread, quote: "gone" })).toBe("detached");
  });

  it("works without a collaboration binding through the quote", () => {
    const doc = newCopy();
    const thread = threadOn(doc, "after the review");
    const { pm } = view(doc);
    expect(resolveAnchor(pm, null, thread)).toMatchObject({ status: "attached", reanchored: true });
  });
});
