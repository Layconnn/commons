import type { EditorState } from "@tiptap/pm/state";

import { DRAFT_SELECTION_BLOCKS_MAX } from "@repo/validators/intelligence";

// The blocks a selection in the page editor covers, in document order, for
// Draft a decision from a selection (H6 FRD, F5.1, FR-32). Textblocks only:
// a list item's or a quote's text lives in its paragraphs. Falls back to the
// block the formatting bar names.
export function selectionBlockIds(state: EditorState, fallback: string): string[] {
  const { from, to } = state.selection;
  const ids: string[] = [];
  state.doc.nodesBetween(from, to, (node) => {
    const id: unknown = node.attrs?.blockId;
    if (node.isTextblock && typeof id === "string" && id && !ids.includes(id)) ids.push(id);
    return ids.length < DRAFT_SELECTION_BLOCKS_MAX;
  });
  return ids.length ? ids : [fallback];
}
