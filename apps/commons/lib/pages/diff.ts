import type { JSONContent } from "@tiptap/core";

import type { VersionDiffBlock } from "@repo/validators/page-history";

import { wordDiff } from "../word-diff";
import { blockList, type BlockInfo } from "./derive";
import { isBlockType } from "./schema/block-id";

// Comparing a version with the current page (knowledge FRD, FR-41; TDD,
// History): blocks are matched by their block id, so a block that moved or
// was edited is the same block, and each one is Added, Removed or Changed.
// Inside a changed block the words that changed are marked (lib/word-diff.ts).
// Pure, so the server answers pageHistory.diff with it and it is unit tested.

type Json = JSONContent;

// Blocks that only hold other blocks: their children are compared instead,
// so a list or a table is never reported on top of its items.
const CONTAINERS = new Set(["bulletList", "orderedList", "taskList", "table", "blockquote", "details", "callout"]);
// Items whose text is their first paragraph: that paragraph is the item.
const ITEMS = new Set(["listItem", "taskItem"]);
// Attributes that change what a block is or says, beyond its text.
const MEANINGFUL_ATTRS = ["level", "checked", "language", "attachmentId", "decisionId", "emoji", "alt", "decorative", "src"] as const;

// How a block without text reads in the comparison.
const ATOM_LABELS: Record<string, string> = {
  horizontalRule: "Divider",
  image: "Image",
  fileBlock: "File",
  decisionEmbed: "Decision",
};

export type ComparedBlock = { blockId: string; type: string; text: string; signature: string };

function attrsByBlock(doc: Json): Map<string, Record<string, unknown>> {
  const attrs = new Map<string, Record<string, unknown>>();
  const visit = (node: Json) => {
    const blockId = node.type && isBlockType(node.type) ? node.attrs?.blockId : null;
    if (typeof blockId === "string" && blockId && !attrs.has(blockId)) attrs.set(blockId, node.attrs ?? {});
    for (const child of node.content ?? []) if (child.type !== "text") visit(child);
  };
  for (const child of doc.content ?? []) visit(child);
  return attrs;
}

function displayText(block: BlockInfo, attrs: Record<string, unknown>): string {
  if (block.type === "taskItem") return `${attrs.checked === true ? "[x]" : "[ ]"} ${block.text}`.trimEnd();
  const atom = ATOM_LABELS[block.type];
  if (atom) return block.text ? `${atom}: ${block.text}` : atom;
  return block.text;
}

// The blocks a reader compares, in document order: containers are left out
// and an item's first paragraph is folded into the item.
export function comparableBlocks(doc: Json): ComparedBlock[] {
  const list = blockList(doc);
  const attrs = attrsByBlock(doc);
  const typeOf = new Map(list.map((block) => [block.blockId, block.type]));
  const blocks: ComparedBlock[] = [];
  const seen = new Set<string>();
  list.forEach((block, index) => {
    if (CONTAINERS.has(block.type)) return;
    // Pasted content can carry a duplicate id until the editor fixes it: the first one counts.
    if (seen.has(block.blockId)) return;
    const previous = list[index - 1];
    if (previous && block.parentBlockId === previous.blockId && ITEMS.has(typeOf.get(previous.blockId) ?? "") && block.text === previous.text) return;
    seen.add(block.blockId);
    const own = attrs.get(block.blockId) ?? {};
    const meaningful = MEANINGFUL_ATTRS.map((name) => (own[name] === undefined || own[name] === null ? "" : String(own[name])));
    blocks.push({ blockId: block.blockId, type: block.type, text: displayText(block, own), signature: `${block.type}\u0000${meaningful.join("\u0000")}` });
  });
  return blocks;
}

const toWords = (before: string, after: string): VersionDiffBlock["words"] =>
  wordDiff(before, after).map((part) => ({ type: part.kind, text: part.text }));

export type BlockDiff = { blocks: VersionDiffBlock[]; counts: { added: number; removed: number; changed: number } };

// From "before" (the version) to "after" (the current page). Removed blocks
// are listed where they stood, between the blocks that survived around them.
export function diffBlocks(before: Json, after: Json): BlockDiff {
  const old = comparableBlocks(before);
  const next = comparableBlocks(after);
  const oldIndex = new Map(old.map((block, index) => [block.blockId, index]));
  const nextIds = new Set(next.map((block) => block.blockId));
  const blocks: VersionDiffBlock[] = [];
  const counts = { added: 0, removed: 0, changed: 0 };
  let cursor = 0;

  const removedUpTo = (end: number) => {
    for (; cursor < end; cursor += 1) {
      const block = old[cursor]!;
      if (nextIds.has(block.blockId)) continue;
      counts.removed += 1;
      blocks.push({ blockId: block.blockId, change: "removed", type: block.type, before: block.text, after: null, words: block.text ? [{ type: "removed", text: block.text }] : [] });
    }
  };

  // For each position, the old index of the next block that survived: an
  // added block follows the removed ones it replaced.
  const nextSurvivor: number[] = new Array(next.length);
  for (let position = next.length - 1, survivor = old.length; position >= 0; position -= 1) {
    nextSurvivor[position] = survivor;
    const index = oldIndex.get(next[position]!.blockId);
    if (index !== undefined) survivor = index;
  }

  next.forEach((block, position) => {
    const index = oldIndex.get(block.blockId);
    if (index === undefined) {
      removedUpTo(nextSurvivor[position]!);
      counts.added += 1;
      blocks.push({ blockId: block.blockId, change: "added", type: block.type, before: null, after: block.text, words: block.text ? [{ type: "added", text: block.text }] : [] });
      return;
    }
    // A block that moved up past others does not pull them back.
    if (index >= cursor) removedUpTo(index);
    const was = old[index]!;
    if (was.text === block.text && was.signature === block.signature) return;
    counts.changed += 1;
    blocks.push({ blockId: block.blockId, change: "changed", type: block.type, before: was.text, after: block.text, words: toWords(was.text, block.text) });
  });
  removedUpTo(old.length);
  return { blocks, counts };
}

// How a block's type reads beside it ("Heading", "To-do").
const TYPE_LABELS: Record<string, string> = {
  paragraph: "Text",
  heading: "Heading",
  codeBlock: "Code",
  listItem: "List item",
  taskItem: "To-do",
  horizontalRule: "Divider",
  image: "Image",
  fileBlock: "File",
  decisionEmbed: "Decision",
  decisionDraft: "Decision to record",
};

export const blockTypeLabel = (type: string) => TYPE_LABELS[type] ?? "Block";

export function diffSummary(counts: BlockDiff["counts"]): string {
  const parts = [
    counts.added ? `${counts.added} added` : null,
    counts.removed ? `${counts.removed} removed` : null,
    counts.changed ? `${counts.changed} changed` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : "No differences from the current page.";
}
