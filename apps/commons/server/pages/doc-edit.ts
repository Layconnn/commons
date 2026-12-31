import * as Y from "yjs";

import { isBlockType, jsonToYXml, newBlockId, writeJsonToFragment, type PageJson } from "../../lib/pages/schema";

// Helpers for server edits through editPageDoc (knowledge TDD, "Document
// store"): they change the Yjs fragment directly, in the encoding the editor
// uses, so the result reaches open editors like any other change.

export type FoundBlock = { element: Y.XmlElement; parent: Y.XmlFragment | Y.XmlElement; index: number; top: number };

// A block by its id, with its parent, its index there and the index of its
// top-level ancestor.
export function findBlock(fragment: Y.XmlFragment, blockId: string): FoundBlock | null {
  const visit = (parent: Y.XmlFragment | Y.XmlElement, top: number | null): FoundBlock | null => {
    const children = parent.toArray();
    for (let index = 0; index < children.length; index += 1) {
      const child = children[index];
      if (!(child instanceof Y.XmlElement)) continue;
      const topIndex = top ?? index;
      if (child.getAttribute("blockId") === blockId) return { element: child, parent, index, top: topIndex };
      const found = visit(child, topIndex);
      if (found) return found;
    }
    return null;
  };
  return visit(fragment, null);
}

const withId = (json: PageJson): PageJson => (json.type && isBlockType(json.type) && !json.attrs?.blockId ? { ...json, attrs: { ...json.attrs, blockId: newBlockId() } } : json);

// Inserts a block after the top-level block that holds blockId (so the new
// block is always valid where it lands), or at the end when that block is gone
// (FR-30: the embed after its source block). Returns the new block's id.
export function insertBlockAfter(fragment: Y.XmlFragment, blockId: string | null, nodeJson: PageJson): string {
  const json = withId(nodeJson);
  const found = blockId ? findBlock(fragment, blockId) : null;
  const at = found ? found.top + 1 : fragment.length;
  fragment.insert(at, [jsonToYXml(json)]);
  return json.attrs?.blockId as string;
}

// Sets (or, with null, removes) attributes on a block (FR-68, FR-69: a to-do's
// decisionId and checked state). Returns false when the block is gone.
export function setBlockAttrs(fragment: Y.XmlFragment, blockId: string, attrs: Record<string, string | number | boolean | null>): boolean {
  const found = findBlock(fragment, blockId);
  if (!found) return false;
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null) found.element.removeAttribute(key);
    else found.element.setAttribute(key, value as string);
  }
  return true;
}

// The page's content becomes this document (FR-42: a restore).
export function replaceContent(fragment: Y.XmlFragment, json: PageJson) {
  writeJsonToFragment(fragment, json);
}

// Every inline node of a type (mentions, chips): fn returns new attributes to
// set, null to remove the node, or undefined to leave it (FR-74: mentions of
// an erased member read "Former member"). Returns how many changed.
export function mapInlineNodes(fragment: Y.XmlFragment, type: string, fn: (attrs: Record<string, unknown>) => Record<string, unknown> | null | undefined): number {
  let changed = 0;
  const visit = (parent: Y.XmlFragment | Y.XmlElement) => {
    const children = parent.toArray();
    for (let index = children.length - 1; index >= 0; index -= 1) {
      const child = children[index];
      if (!(child instanceof Y.XmlElement)) continue;
      if (child.nodeName === type) {
        const next = fn(child.getAttributes() as Record<string, unknown>);
        if (next === null) {
          parent.delete(index, 1);
          changed += 1;
        } else if (next) {
          for (const [key, value] of Object.entries(next)) {
            if (value === null || value === undefined) child.removeAttribute(key);
            else child.setAttribute(key, value as string);
          }
          changed += 1;
        }
        continue;
      }
      visit(child);
    }
  };
  visit(fragment);
  return changed;
}
