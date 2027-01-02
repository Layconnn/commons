import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection, Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

import { withFreshBlockIds } from "../schema";

// Block actions (knowledge FRD, FR-16, F5): the block the cursor is in, and
// moving, duplicating, deleting and turning it into another type. A block is
// a list item or to-do when the cursor is in one, otherwise the top-level
// block; moves swap it with its neighbour in the same parent and keep its
// block id, so comments, links and tasks follow it.

export type BlockRef = { pos: number; node: PMNode };

const ITEM_TYPES = new Set(["listItem", "taskItem"]);

export function currentBlock(state: EditorState): BlockRef | null {
  const { selection } = state;
  if (selection instanceof NodeSelection && selection.node.isBlock) {
    const $pos = state.doc.resolve(selection.from);
    // A selected list item, or a selected top-level atom (image, file, embed).
    if ($pos.depth === 0 || ITEM_TYPES.has(selection.node.type.name)) return { pos: selection.from, node: selection.node };
  }
  const { $from } = selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (ITEM_TYPES.has(node.type.name)) return { pos: $from.before(depth), node };
  }
  if ($from.depth >= 1) return { pos: $from.before(1), node: $from.node(1) };
  if (selection instanceof NodeSelection) return { pos: selection.from, node: selection.node };
  return null;
}

// The block with this id, anywhere in the document.
export function findBlock(doc: PMNode, blockId: string): BlockRef | null {
  let found: BlockRef | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.attrs.blockId === blockId) {
      found = { pos, node };
      return false;
    }
    return true;
  });
  return found;
}

// A block link's brief highlight (FR-22): a node decoration, so it survives
// ProseMirror redrawing the block. Set with tr.setMeta(blockFlashKey, blockId),
// cleared with null.
type FlashState = { blockId: string | null; decorations: DecorationSet };

export const blockFlashKey = new PluginKey<FlashState>("pageBlockFlash");

function flashDecorations(doc: PMNode, blockId: string | null): DecorationSet {
  const block = blockId ? findBlock(doc, blockId) : null;
  if (!block) return DecorationSet.empty;
  return DecorationSet.create(doc, [Decoration.node(block.pos, block.pos + block.node.nodeSize, { class: "page-block-flash" })]);
}

export function blockFlashPlugin(): Plugin<FlashState> {
  return new Plugin<FlashState>({
    key: blockFlashKey,
    state: {
      init: () => ({ blockId: null, decorations: DecorationSet.empty }),
      apply(tr, value) {
        const meta = tr.getMeta(blockFlashKey) as string | null | undefined;
        if (meta !== undefined) return { blockId: meta, decorations: flashDecorations(tr.doc, meta) };
        if (!value.blockId || !tr.docChanged) return value;
        return { blockId: value.blockId, decorations: flashDecorations(tr.doc, value.blockId) };
      },
    },
    props: { decorations: (state) => blockFlashKey.getState(state)?.decorations ?? DecorationSet.empty },
  });
}

// The selection inside a block after it moved by `shift`.
function keepSelection(tr: Transaction, state: EditorState, shift: number) {
  const { selection } = state;
  if (selection instanceof NodeSelection) {
    tr.setSelection(NodeSelection.create(tr.doc, selection.from + shift));
    return;
  }
  const clamp = (value: number) => Math.max(0, Math.min(tr.doc.content.size, value));
  tr.setSelection(TextSelection.create(tr.doc, clamp(selection.anchor + shift), clamp(selection.head + shift)));
}

// Swaps the block with its previous (-1) or next (1) sibling; null at an edge.
export function moveBlockTr(state: EditorState, block: BlockRef, direction: -1 | 1): Transaction | null {
  const $pos = state.doc.resolve(block.pos);
  const parent = $pos.parent;
  const index = $pos.index();
  const end = block.pos + block.node.nodeSize;
  // The only item of a list moves the whole list.
  if (ITEM_TYPES.has(block.node.type.name) && parent.childCount === 1 && $pos.depth > 0) {
    return moveBlockTr(state, { pos: $pos.before(), node: parent }, direction);
  }
  if (direction < 0) {
    if (index === 0) return null;
    const previous = parent.child(index - 1);
    const target = block.pos - previous.nodeSize;
    const tr = state.tr.delete(block.pos, end).insert(target, block.node);
    keepSelection(tr, state, target - block.pos);
    return tr.scrollIntoView();
  }
  if (index >= parent.childCount - 1) return null;
  const next = parent.child(index + 1);
  const tr = state.tr.delete(block.pos, end).insert(block.pos + next.nodeSize, block.node);
  keepSelection(tr, state, next.nodeSize);
  return tr.scrollIntoView();
}

// A copy right after the block, with new block ids (FR-16 Duplicate).
export function duplicateBlockTr(state: EditorState, block: BlockRef): Transaction {
  const copy = state.schema.nodeFromJSON(withFreshBlockIds(block.node.toJSON()));
  return state.tr.insert(block.pos + block.node.nodeSize, copy);
}

export function deleteBlockTr(state: EditorState, block: BlockRef): Transaction {
  const $pos = state.doc.resolve(block.pos);
  // The only block of the page becomes an empty paragraph.
  if ($pos.depth === 0 && state.doc.childCount === 1) {
    return state.tr.replaceWith(0, state.doc.content.size, state.schema.nodes.paragraph!.create());
  }
  return state.tr.delete(block.pos, block.pos + block.node.nodeSize);
}

// Turn into (FR-16): the text block types a block can become.
export const TURN_INTO = [
  { id: "paragraph", label: "Text" },
  { id: "heading:1", label: "Heading 1" },
  { id: "heading:2", label: "Heading 2" },
  { id: "heading:3", label: "Heading 3" },
  { id: "bulletList", label: "Bulleted list" },
  { id: "orderedList", label: "Numbered list" },
  { id: "taskList", label: "To-do" },
  { id: "blockquote", label: "Quote" },
  { id: "callout", label: "Callout" },
  { id: "codeBlock", label: "Code" },
] as const;
export type TurnIntoId = (typeof TURN_INTO)[number]["id"];

export function turnInto(editor: Editor, block: BlockRef, target: TurnIntoId): boolean {
  // The cursor goes into the block's first text, where the commands act.
  let inside = block.pos + 1;
  block.node.descendants((node, pos) => {
    if (inside !== block.pos + 1) return false;
    if (node.isTextblock) { inside = block.pos + 1 + pos + 1; return false; }
    return true;
  });
  const chain = editor.chain().focus().setTextSelection(Math.min(inside, editor.state.doc.content.size));
  // Out of lists and wrappers first, so each target starts from plain text.
  const plain = chain.clearNodes();
  const [type, level] = target.split(":");
  switch (type) {
    case "paragraph": return plain.setParagraph().run();
    case "heading": return plain.setHeading({ level: Number(level) as 1 | 2 | 3 }).run();
    case "bulletList": return plain.toggleBulletList().run();
    case "orderedList": return plain.toggleOrderedList().run();
    case "taskList": return plain.toggleTaskList().run();
    case "blockquote": return plain.toggleBlockquote().run();
    case "callout": return plain.wrapIn("callout").run();
    case "codeBlock": return plain.setCodeBlock().run();
    default: return false;
  }
}

// The block's text, for quotes in Comment and Propose decision.
export function blockText(node: PMNode): string {
  return node.textBetween(0, node.content.size, " ", (leaf) => {
    if (leaf.type.name === "mention") return `@${leaf.attrs.label ?? ""}`;
    if (leaf.type.name === "dateChip") return String(leaf.attrs.date ?? "");
    return "";
  }).trim();
}

export function blockLink(origin: string, workspaceId: string, pageId: string, blockId: string): string {
  return `${origin}/workspace/${workspaceId}/pages/${pageId}#b-${blockId}`;
}
