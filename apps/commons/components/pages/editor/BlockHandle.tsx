"use client";

import { DragHandle } from "@tiptap/extension-drag-handle-react";
import type { Node as PMNode } from "@tiptap/pm/model";
import { useCurrentEditor, useEditorState } from "@tiptap/react";
import { EllipsisVertical, GripVertical } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { createPortal } from "react-dom";

import { floatPanelClasses } from "@/components/ui/overlay";
import { blockText, currentBlock, type BlockRef } from "@/lib/pages/editor/blocks";
import { BlockMenu } from "./BlockMenu";

// The block handle (knowledge FRD, FR-16, F5; NFR-4, NFR-5): with a mouse, a
// grip beside the block under the pointer (drag to reorder, click for the
// block menu); on touch screens, a "⋮" beside the block the cursor is in;
// from the keyboard, Mod+/ opens the same menu for the current block.

type MenuState = { blockId: string; text: string; left: number; top: number };

function useCoarsePointer() {
  const [coarse, setCoarse] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const query = window.matchMedia("(pointer: coarse)");
    const update = () => setCoarse(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return coarse;
}

const MENU_WIDTH = 248;

function menuPlace(rect: DOMRect) {
  const width = window.innerWidth;
  return { left: Math.max(8, Math.min(rect.left, width - MENU_WIDTH - 8)), top: Math.min(rect.bottom + 4, window.innerHeight - 120) };
}

export function BlockHandle({ workspaceId, pageId, isPrivate, openRef }: {
  workspaceId: string;
  pageId: string;
  isPrivate: boolean;
  // Mod+/ calls this to open the menu for the block the cursor is in.
  openRef: MutableRefObject<(() => void) | null>;
}) {
  const { editor } = useCurrentEditor();
  const coarse = useCoarsePointer();
  const hovered = useRef<{ node: PMNode; pos: number } | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const current = useEditorState({
    editor,
    selector: ({ editor: instance }) => {
      if (!instance || !instance.isFocused) return null;
      const block = currentBlock(instance.state);
      return block ? { pos: block.pos, blockId: (block.node.attrs.blockId as string | null) ?? null } : null;
    },
  });

  const open = useCallback((block: BlockRef, rect: DOMRect) => {
    const blockId = block.node.attrs.blockId as string | null;
    if (!blockId) return;
    setMenu({ blockId, text: blockText(block.node).slice(0, 300), ...menuPlace(rect) });
  }, []);

  useEffect(() => {
    openRef.current = () => {
      if (!editor) return;
      const block = currentBlock(editor.state);
      if (!block) return;
      const dom = editor.view.nodeDOM(block.pos);
      const rect = dom instanceof HTMLElement ? dom.getBoundingClientRect() : editor.view.dom.getBoundingClientRect();
      open(block, rect);
    };
    return () => { openRef.current = null; };
  }, [editor, openRef, open]);

  // A click outside closes the menu.
  useEffect(() => {
    if (!menu) return;
    const onDown = (event: MouseEvent) => { if (panel.current && !panel.current.contains(event.target as Node)) setMenu(null); };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [menu]);

  if (!editor) return null;

  let touchButton = null;
  if (coarse && current?.blockId) {
    const dom = editor.view.nodeDOM(current.pos);
    const host = editor.view.dom.parentElement;
    if (dom instanceof HTMLElement && host) {
      const top = dom.getBoundingClientRect().top - host.getBoundingClientRect().top;
      touchButton = <button
        type="button"
        aria-label="Block actions"
        aria-haspopup="menu"
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          const block = currentBlock(editor.state);
          if (block) open(block, event.currentTarget.getBoundingClientRect());
        }}
        style={{ top }}
        className="absolute left-0 z-10 grid size-7 place-items-center rounded-md text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring"
      ><EllipsisVertical size={16} aria-hidden="true" /></button>;
    }
  }

  return <>
    {!coarse ? <DragHandle editor={editor} className="page-drag-handle" onNodeChange={({ node, pos }) => { hovered.current = node ? { node, pos } : null; }}>
      <button
        type="button"
        aria-label="Block actions. Drag to move"
        aria-haspopup="menu"
        title="Drag to move · Click for actions"
        onClick={(event) => {
          const target = hovered.current;
          if (target) open({ node: target.node, pos: target.pos }, event.currentTarget.getBoundingClientRect());
        }}
        className="grid h-7 w-6 cursor-grab place-items-center rounded-md text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring active:cursor-grabbing"
      ><GripVertical size={16} aria-hidden="true" /></button>
    </DragHandle> : null}
    {touchButton}
    {menu && typeof document !== "undefined" ? createPortal(<div
      ref={panel}
      className={`${floatPanelClasses} fixed z-50 shadow-float`}
      style={{ left: menu.left, top: menu.top, width: MENU_WIDTH }}
    >
      <BlockMenu workspaceId={workspaceId} pageId={pageId} blockId={menu.blockId} text={menu.text} isPrivate={isPrivate} onClose={() => setMenu(null)} />
    </div>, document.body) : null}
  </>;
}
