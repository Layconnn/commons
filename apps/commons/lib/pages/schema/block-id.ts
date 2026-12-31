import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { ySyncPluginKey } from "@tiptap/y-tiptap";

// Stable block ids (knowledge TDD, "Shared modules"; FRD "Block"): every block
// node carries a blockId attribute. Comments, block links (#b-<id>), action
// items, references and history diffs all key on it. Missing ids are filled
// and duplicates (a paste, a split) replaced after each local change; changes
// that arrived from others (y-sync transactions) are left alone, since their
// author's editor already did this.

export const BLOCK_TYPES = [
  "paragraph", "heading", "blockquote", "codeBlock", "bulletList", "orderedList", "listItem",
  "taskList", "taskItem", "horizontalRule", "table", "image", "details",
  "callout", "fileBlock", "decisionEmbed", "decisionDraft",
] as const;

const BLOCK_TYPE_SET = new Set<string>(BLOCK_TYPES);
export const isBlockType = (type: string) => BLOCK_TYPE_SET.has(type);

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";

// "b" and 11 random characters: about 57 bits, unique enough within a page.
export function newBlockId(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(11));
  let id = "b";
  for (const byte of bytes) id += ALPHABET[byte % ALPHABET.length];
  return id;
}

export const blockIdPluginKey = new PluginKey("blockId");

export const BlockId = Extension.create({
  name: "blockId",

  addGlobalAttributes() {
    return [{
      types: [...BLOCK_TYPES],
      attributes: {
        blockId: {
          default: null,
          // A split block gets a new id, not a copy.
          keepOnSplit: false,
          parseHTML: (element) => element.getAttribute("data-block-id"),
          renderHTML: (attributes) => (attributes.blockId ? { "data-block-id": attributes.blockId as string } : {}),
        },
      },
    }];
  },

  addProseMirrorPlugins() {
    return [new Plugin({
      key: blockIdPluginKey,
      appendTransaction(transactions, _oldState, newState) {
        if (!transactions.some((transaction) => transaction.docChanged)) return null;
        if (transactions.some((transaction) => transaction.getMeta(ySyncPluginKey) || transaction.getMeta(blockIdPluginKey))) return null;
        const tr = newState.tr;
        const seen = new Set<string>();
        let changed = false;
        newState.doc.descendants((node, pos) => {
          if (!BLOCK_TYPE_SET.has(node.type.name)) return true;
          const current = node.attrs.blockId as string | null;
          if (current && !seen.has(current)) {
            seen.add(current);
            return true;
          }
          const next = newBlockId();
          seen.add(next);
          tr.setNodeAttribute(pos, "blockId", next);
          changed = true;
          return true;
        });
        if (!changed) return null;
        return tr.setMeta(blockIdPluginKey, true).setMeta("addToHistory", false);
      },
    })];
  },
});
