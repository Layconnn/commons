import { describe, expect, it } from "vitest";

import { blockTypeLabel, comparableBlocks, diffBlocks, diffSummary } from "./diff";

// History compare (knowledge FRD, FR-41): blocks matched by id, Added,
// Removed and Changed, words inside changed blocks.

const text = (value: string) => ({ type: "text", text: value });
const p = (blockId: string, value: string) => ({ type: "paragraph", attrs: { blockId }, content: value ? [text(value)] : [] });
const h = (blockId: string, level: number, value: string) => ({ type: "heading", attrs: { blockId, level }, content: [text(value)] });
const doc = (...content: unknown[]) => ({ type: "doc", content }) as never;
const task = (blockId: string, checked: boolean, value: string, paragraphId = `${blockId}p`) => ({
  type: "taskItem", attrs: { blockId, checked }, content: [p(paragraphId, value)],
});

describe("diffBlocks", () => {
  it("finds nothing between identical documents", () => {
    const page = doc(h("h1", 1, "Plan"), p("a", "Ship on Friday"));
    expect(diffBlocks(page, page)).toEqual({ blocks: [], counts: { added: 0, removed: 0, changed: 0 } });
  });

  it("marks added, removed and changed blocks by block id, with word changes", () => {
    const before = doc(p("a", "Ship on Friday"), p("b", "Old note"), p("c", "Same"));
    const after = doc(p("a", "Ship on Monday"), p("c", "Same"), p("d", "New idea"));
    const result = diffBlocks(before, after);
    expect(result.counts).toEqual({ added: 1, removed: 1, changed: 1 });
    expect(result.blocks.map((block) => [block.blockId, block.change])).toEqual([["a", "changed"], ["b", "removed"], ["d", "added"]]);
    const changed = result.blocks[0]!;
    expect(changed.before).toBe("Ship on Friday");
    expect(changed.after).toBe("Ship on Monday");
    expect(changed.words).toEqual([
      { type: "same", text: "Ship on " },
      { type: "removed", text: "Friday" },
      { type: "added", text: "Monday" },
    ]);
    expect(result.blocks[1]!.words).toEqual([{ type: "removed", text: "Old note" }]);
    expect(result.blocks[2]!.words).toEqual([{ type: "added", text: "New idea" }]);
  });

  it("matches a moved block by id instead of reporting it removed and added", () => {
    const before = doc(p("a", "First"), p("b", "Second"));
    const after = doc(p("b", "Second"), p("a", "First"));
    expect(diffBlocks(before, after).blocks).toEqual([]);
  });

  it("lists the blocks a new one replaced before it", () => {
    const before = doc(p("a", "Ship on Friday"), p("b", "Old note"));
    const after = doc(p("a", "Ship on Monday"), p("c", "New idea"));
    expect(diffBlocks(before, after).blocks.map((block) => [block.blockId, block.change])).toEqual([["a", "changed"], ["b", "removed"], ["c", "added"]]);
  });

  it("keeps removed blocks where they stood", () => {
    const before = doc(p("a", "One"), p("x", "Gone"), p("b", "Two"), p("y", "Also gone"));
    const after = doc(p("a", "One"), p("b", "Two"));
    expect(diffBlocks(before, after).blocks.map((block) => block.blockId)).toEqual(["x", "y"]);
  });

  it("reports attribute changes that alter a block: a ticked to-do, a heading level", () => {
    const before = doc({ type: "taskList", attrs: { blockId: "l" }, content: [task("t", false, "Book the venue")] }, h("h", 2, "Budget"));
    const after = doc({ type: "taskList", attrs: { blockId: "l" }, content: [task("t", true, "Book the venue")] }, h("h", 1, "Budget"));
    const result = diffBlocks(before, after);
    expect(result.blocks.map((block) => [block.blockId, block.change, block.before, block.after])).toEqual([
      ["t", "changed", "[ ] Book the venue", "[x] Book the venue"],
      ["h", "changed", "Budget", "Budget"],
    ]);
  });
});

describe("comparableBlocks", () => {
  it("leaves out containers and folds an item's first paragraph into the item", () => {
    const page = doc({
      type: "bulletList", attrs: { blockId: "ul" },
      content: [{ type: "listItem", attrs: { blockId: "li" }, content: [p("lp", "Point"), p("lp2", "More")] }],
    }, { type: "horizontalRule", attrs: { blockId: "hr" } });
    expect(comparableBlocks(page).map((block) => [block.blockId, block.type, block.text])).toEqual([
      ["li", "listItem", "Point"],
      ["lp2", "paragraph", "More"],
      ["hr", "horizontalRule", "Divider"],
    ]);
  });

  it("counts a duplicated id once", () => {
    expect(comparableBlocks(doc(p("a", "One"), p("a", "Copy"))).map((block) => block.text)).toEqual(["One"]);
  });
});

describe("labels", () => {
  it("names block types and summarises counts", () => {
    expect(blockTypeLabel("taskItem")).toBe("To-do");
    expect(blockTypeLabel("somethingNew")).toBe("Block");
    expect(diffSummary({ added: 2, removed: 0, changed: 1 })).toBe("2 added, 1 changed");
    expect(diffSummary({ added: 0, removed: 0, changed: 0 })).toBe("No differences from the current page.");
  });
});
