"use client";

import { useCurrentEditor } from "@tiptap/react";
import { ArrowDown, ArrowUp, ChevronRight, Copy, Link2, Repeat2, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { CommentAction } from "@/components/pages/comments/CommentAction";
import { ProposeDecisionAction } from "@/components/pages/decisions/ProposeDecisionAction";
import { menuItemClasses } from "@/components/ui/overlay";
import { blockLink, deleteBlockTr, duplicateBlockTr, findBlock, moveBlockTr, TURN_INTO, turnInto, type BlockRef } from "@/lib/pages/editor/blocks";
import { MOVE_COPY } from "@/lib/pages/editor/keymap";
import { usePageEditor } from "./context";

// A block's handle menu (knowledge FRD, FR-16): Turn into, Duplicate, Move up,
// Move down, Copy link to block, Delete, and the actions other rows add (slot
// list below). Every action is keyboard reachable and announced. A menu:
// focus starts on the first item, arrows, Home and End move, Escape closes
// and focus goes back to the text. Readers get Copy link (and the rows'
// reader actions, such as Comment).
export type BlockMenuProps = {
  workspaceId: string;
  pageId: string;
  blockId: string;
  // The block's text, the quote for the actions below.
  text: string;
  isPrivate: boolean;
  onClose: () => void;
};

function Item({ icon, children, onSelect, danger = false, expanded }: { icon: ReactNode; children: ReactNode; onSelect: () => void; danger?: boolean; expanded?: boolean }) {
  return <button
    type="button"
    role="menuitem"
    tabIndex={-1}
    aria-expanded={expanded}
    onClick={onSelect}
    className={`${menuItemClasses} ${danger ? "text-danger hover:text-danger" : ""}`}
  >
    <span aria-hidden="true" className="grid size-5 place-items-center">{icon}</span>
    <span className="min-w-0 flex-1 truncate">{children}</span>
    {expanded !== undefined ? <ChevronRight size={14} aria-hidden="true" className={`transition-transform ${expanded ? "rotate-90" : ""}`} /> : null}
  </button>;
}

async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}

export function BlockMenu({ workspaceId, pageId, blockId, text, isPrivate, onClose }: BlockMenuProps) {
  const { editor } = useCurrentEditor();
  const { announce } = usePageEditor();
  const [turning, setTurning] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const editable = Boolean(editor?.isEditable);

  useEffect(() => {
    menu.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
  }, []);

  const close = (message?: string) => {
    if (message) announce(message);
    onClose();
    editor?.commands.focus();
  };
  const withBlock = (action: (block: BlockRef) => string | void) => () => {
    const block = editor ? findBlock(editor.state.doc, blockId) : null;
    if (!editor || !block) { close("That block is gone."); return; }
    const message = action(block);
    close(message || undefined);
  };
  const move = (direction: -1 | 1) => withBlock((block) => {
    const tr = moveBlockTr(editor!.state, block, direction);
    if (!tr) return direction < 0 ? MOVE_COPY.top : MOVE_COPY.bottom;
    editor!.view.dispatch(tr);
    return direction < 0 ? MOVE_COPY.up : MOVE_COPY.down;
  });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") { event.preventDefault(); close(); return; }
    if (event.key === "Tab") { event.preventDefault(); close(); return; }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const items = Array.from(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []);
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    event.preventDefault();
    items[next]?.focus();
  };

  return <div ref={menu} role="menu" aria-label="Block actions" onKeyDown={onKeyDown} className="flex w-60 flex-col gap-0.5 p-1">
    {editable ? <>
      <Item icon={<Repeat2 size={15} />} expanded={turning} onSelect={() => setTurning((value) => !value)}>Turn into</Item>
      {turning ? <div role="group" aria-label="Turn into" className="ml-4 flex flex-col gap-0.5 border-l border-border-subtle pl-1">
        {TURN_INTO.map((target) => <Item key={target.id} icon={<span className="size-1.5 rounded-full bg-text-muted" />} onSelect={withBlock((block) => { turnInto(editor!, block, target.id); return `Turned into ${target.label}`; })}>{target.label}</Item>)}
      </div> : null}
      <Item icon={<Copy size={15} />} onSelect={withBlock((block) => { editor!.view.dispatch(duplicateBlockTr(editor!.state, block)); return "Duplicated"; })}>Duplicate</Item>
      <Item icon={<ArrowUp size={15} />} onSelect={move(-1)}>Move up</Item>
      <Item icon={<ArrowDown size={15} />} onSelect={move(1)}>Move down</Item>
    </> : null}
    <Item icon={<Link2 size={15} />} onSelect={() => {
      void copyText(blockLink(window.location.origin, workspaceId, pageId, blockId)).then((copied) => close(copied ? "Link to block copied" : "The link could not be copied."));
    }}>Copy link to block</Item>
    {/* H4 slots (block menu actions): knowledge rows replace their own placeholder with one line. */}
    <ProposeDecisionAction workspaceId={workspaceId} pageId={pageId} blockId={blockId} quote={text} isPrivate={isPrivate} onDone={onClose} role="menuitem" />
    <CommentAction pageId={pageId} blockId={blockId} quote={text} anchorStart={null} anchorEnd={null} onDone={onClose} role="menuitem" />
    {/* /H4 slots */}
    {editable ? <>
      <span aria-hidden="true" className="my-1 h-px bg-border-subtle" />
      <Item icon={<Trash2 size={15} />} danger onSelect={withBlock((block) => { editor!.view.dispatch(deleteBlockTr(editor!.state, block)); return "Block deleted"; })}>Delete</Item>
    </> : null}
  </div>;
}
