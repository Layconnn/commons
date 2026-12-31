import type { Node as PMNode } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import {
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
  type ProsemirrorMapping,
} from "@tiptap/y-tiptap";
import * as Y from "yjs";

import { PAGE_COMMENT_QUOTE_MAX } from "@repo/validators/page-comment";

import { fromBase64, toBase64 } from "./base64";

// Comment anchors (knowledge TDD, "Why comments are anchored, not marks";
// FRD FR-34, FR-37). A thread keeps its range as two Yjs relative positions
// (base64) and its quote, so commenting never edits the document. Relative
// positions follow the text through concurrent edits before, after and
// inside the range. When they collapse (the text was deleted, or a restored
// version brought it back as new text), the thread re-anchors by finding its
// quote in its original block, then anywhere in the page; otherwise it is
// Detached and keeps its quote. A block comment (no relative positions)
// covers its block while the block exists. Browser and server safe.

// The parts of y-tiptap's binding an anchor needs: the shared document, the
// page fragment and the Yjs-to-ProseMirror node mapping of the current doc.
export type AnchorBinding = { doc: Y.Doc; type: Y.XmlFragment; mapping: ProsemirrorMapping };

export type ThreadAnchor = {
  id: string;
  blockId: string | null;
  quote: string;
  anchorStart: string | null;
  anchorEnd: string | null;
};

export type ResolvedAnchor =
  // from and to are ProseMirror positions; whole marks a block comment shown
  // over its whole block (an atom block such as an image or a table).
  | { status: "attached"; from: number; to: number; reanchored: boolean; whole?: boolean }
  | { status: "detached" };

export type SelectionAnchor = {
  blockId: string | null;
  quote: string;
  anchorStart: string | null;
  anchorEnd: string | null;
};

// The binding of an editor that runs Tiptap's Collaboration extension, or
// null (no collaboration yet, or a plain editor in tests).
export function bindingFromState(state: EditorState): AnchorBinding | null {
  const sync = ySyncPluginKey.getState(state);
  if (!sync?.binding) return null;
  return { doc: sync.doc, type: sync.type, mapping: sync.binding.mapping };
}

export function encodeRelative(position: Y.RelativePosition): string {
  return toBase64(Y.encodeRelativePosition(position));
}

export function decodeRelative(text: string | null): Y.RelativePosition | null {
  if (!text) return null;
  try {
    return Y.decodeRelativePosition(fromBase64(text));
  } catch {
    return null;
  }
}

export function anchorRange(binding: AnchorBinding, from: number, to: number): { anchorStart: string; anchorEnd: string } {
  return {
    anchorStart: encodeRelative(absolutePositionToRelativePosition(from, binding.type, binding.mapping)),
    anchorEnd: encodeRelative(absolutePositionToRelativePosition(to, binding.type, binding.mapping)),
  };
}

// ---------------------------------------------------------------------------
// Text index: the page's text with the ProseMirror position of every
// character, textblocks separated by a newline (position -1). Inline atoms
// (mentions, chips) add no characters, so a quote never depends on how a
// chip renders.
// ---------------------------------------------------------------------------

type TextIndex = { text: string; positions: number[] };

function indexOf(node: PMNode, offset: number): TextIndex {
  let text = "";
  const positions: number[] = [];
  const addBlock = (block: PMNode, start: number) => {
    if (text) { text += "\n"; positions.push(-1); }
    block.forEach((child, childOffset) => {
      if (!child.isText || !child.text) return;
      const at = start + 1 + childOffset;
      for (let index = 0; index < child.text.length; index += 1) {
        text += child.text[index];
        positions.push(at + index);
      }
    });
  };
  if (node.isTextblock) addBlock(node, offset - 1);
  else node.descendants((child, pos) => {
    if (!child.isTextblock) return true;
    addBlock(child, offset + pos);
    return false;
  });
  return { text, positions };
}

const normalizeQuote = (value: string) => value.trim().slice(0, PAGE_COMMENT_QUOTE_MAX).trim();

// The quote a range stores (up to 300 characters).
export function quoteOf(doc: PMNode, from: number, to: number): string {
  const index = indexOf(doc, 0);
  let text = "";
  for (let at = 0; at < index.positions.length; at += 1) {
    const pos = index.positions[at]!;
    if (pos === -1) {
      if (text && !text.endsWith("\n")) text += "\n";
      continue;
    }
    if (pos >= from && pos < to) text += index.text[at];
  }
  return normalizeQuote(text);
}

// The block with this id: its position and node.
export function findBlock(doc: PMNode, blockId: string): { pos: number; node: PMNode } | null {
  let found: { pos: number; node: PMNode } | null = null;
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

// The id of the innermost block around a position.
export function blockIdAt(doc: PMNode, pos: number): string | null {
  const resolved = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
  for (let depth = resolved.depth; depth > 0; depth -= 1) {
    const id = resolved.node(depth).attrs.blockId;
    if (typeof id === "string" && id) return id;
  }
  return null;
}

function search(index: TextIndex, quote: string): { from: number; to: number } | null {
  if (!quote) return null;
  const at = index.text.indexOf(quote);
  if (at < 0) return null;
  const from = index.positions[at];
  const last = index.positions[at + quote.length - 1];
  if (from === undefined || last === undefined || from < 0 || last < 0) return null;
  return { from, to: last + 1 };
}

// The quote's first occurrence in its block, then anywhere in the page.
export function findQuote(doc: PMNode, quote: string, blockId: string | null): { from: number; to: number } | null {
  const wanted = normalizeQuote(quote);
  if (!wanted) return null;
  if (blockId) {
    const block = findBlock(doc, blockId);
    if (block) {
      const found = search(indexOf(block.node, block.pos + 1), wanted);
      if (found) return found;
    }
  }
  return search(indexOf(doc, 0), wanted);
}

function blockCover(doc: PMNode, blockId: string): ResolvedAnchor | null {
  const block = findBlock(doc, blockId);
  if (!block) return null;
  const { node, pos } = block;
  if (node.isTextblock && node.content.size > 0) return { status: "attached", from: pos + 1, to: pos + node.nodeSize - 1, reanchored: false };
  return { status: "attached", from: pos, to: pos + node.nodeSize, reanchored: false, whole: true };
}

function resolveRelative(binding: AnchorBinding, text: string | null, size: number): number | null {
  const relative = decodeRelative(text);
  if (!relative) return null;
  try {
    const pos = relativePositionToAbsolutePosition(binding.doc, binding.type, relative, binding.mapping);
    return pos === null ? null : Math.max(0, Math.min(pos, size));
  } catch {
    return null;
  }
}

// Where a thread's range is in the current document.
export function resolveAnchor(doc: PMNode, binding: AnchorBinding | null, thread: ThreadAnchor): ResolvedAnchor {
  if (thread.anchorStart && thread.anchorEnd && binding) {
    const from = resolveRelative(binding, thread.anchorStart, doc.content.size);
    const to = resolveRelative(binding, thread.anchorEnd, doc.content.size);
    if (from !== null && to !== null && from < to && quoteOf(doc, from, to)) return { status: "attached", from, to, reanchored: false };
  } else if (!thread.anchorStart && thread.blockId) {
    const cover = blockCover(doc, thread.blockId);
    if (cover) return cover;
  }
  const found = findQuote(doc, thread.quote, thread.blockId);
  if (found) return { status: "attached", ...found, reanchored: true };
  return { status: "detached" };
}

// The anchor of the editor's selection, for "Comment" in the formatting bar:
// relative positions when the editor collaborates, the block and the quote.
// Null for an empty selection.
export function selectionAnchor(state: EditorState): SelectionAnchor | null {
  const { from, to, empty } = state.selection;
  if (empty) return null;
  const quote = quoteOf(state.doc, from, to);
  if (!quote) return null;
  const binding = bindingFromState(state);
  const range = binding ? anchorRange(binding, from, to) : null;
  return { blockId: blockIdAt(state.doc, from), quote, anchorStart: range?.anchorStart ?? null, anchorEnd: range?.anchorEnd ?? null };
}

// The anchor for "Comment" in a block's menu: the whole block, its text as the quote.
export function blockAnchor(doc: PMNode, blockId: string): SelectionAnchor | null {
  const block = findBlock(doc, blockId);
  if (!block) return null;
  return { blockId, quote: normalizeQuote(block.node.textContent), anchorStart: null, anchorEnd: null };
}
