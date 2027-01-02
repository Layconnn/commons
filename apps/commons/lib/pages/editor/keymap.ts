import { Extension, type Editor } from "@tiptap/core";

import { currentBlock, moveBlockTr } from "./blocks";

// Block keys (knowledge FRD, FR-16; NFR-4): Alt+Shift+Up and Down move the
// current block and say so ("Moved up"); Mod+/ opens the current block's
// menu, the keyboard path to every block action.

export const MOVE_COPY = {
  up: "Moved up",
  down: "Moved down",
  top: "Already at the top",
  bottom: "Already at the bottom",
} as const;

export function moveCurrentBlock(editor: Editor, direction: -1 | 1): string {
  const block = currentBlock(editor.state);
  const tr = block ? moveBlockTr(editor.state, block, direction) : null;
  if (!tr) return direction < 0 ? MOVE_COPY.top : MOVE_COPY.bottom;
  editor.view.dispatch(tr);
  return direction < 0 ? MOVE_COPY.up : MOVE_COPY.down;
}

export type BlockKeymapOptions = {
  announce: (message: string) => void;
  openBlockMenu: () => void;
};

export const BlockKeymap = Extension.create<BlockKeymapOptions>({
  name: "pageBlockKeymap",

  addOptions() {
    return { announce: () => undefined, openBlockMenu: () => undefined };
  },

  addKeyboardShortcuts() {
    const move = (direction: -1 | 1) => () => {
      if (!this.editor.isEditable) return false;
      this.options.announce(moveCurrentBlock(this.editor, direction));
      return true;
    };
    return {
      "Alt-Shift-ArrowUp": move(-1),
      "Alt-Shift-ArrowDown": move(1),
      // Readers too: Copy link and the reader actions other rows add.
      "Mod-/": () => {
        this.options.openBlockMenu();
        return true;
      },
    };
  },
});
