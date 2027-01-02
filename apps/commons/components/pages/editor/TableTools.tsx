"use client";

import { useCurrentEditor, useEditorState, type Editor } from "@tiptap/react";
import { Columns3, Rows3, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

// Table controls (knowledge FRD, FR-13): while the cursor is in a table, a
// bar above it adds and removes rows and columns, switches the header row
// and deletes the table.

const toolClasses = "inline-flex min-h-9 pointer-coarse:min-h-11 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50";

export function TableTools() {
  const { editor } = useCurrentEditor();
  const table = useEditorState({
    editor,
    selector: ({ editor: instance }) => {
      if (!instance?.isEditable || !instance.isActive("table")) return null;
      const { $from } = instance.state.selection;
      for (let depth = $from.depth; depth > 0; depth -= 1) {
        if ($from.node(depth).type.name === "table") return { pos: $from.before(depth) };
      }
      return null;
    },
  });
  const [rect, setRect] = useState<DOMRect | null>(null);

  useEffect(() => {
    if (!editor || !table) return;
    const measure = () => {
      const dom = editor.view.nodeDOM(table.pos);
      const element = dom instanceof HTMLElement ? dom : null;
      setRect(element ? element.getBoundingClientRect() : null);
    };
    measure();
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    editor.on("transaction", measure);
    return () => {
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
      editor.off("transaction", measure);
    };
  }, [editor, table]);

  if (!editor || !table || !rect || typeof document === "undefined") return null;
  const top = Math.max(8, rect.top - 44);
  type Chain = ReturnType<Editor["chain"]>;
  const run = (command: (chain: Chain) => Chain) => command(editor.chain().focus()).run();

  return createPortal(<div
    role="toolbar"
    aria-label="Table"
    className="glass-float fixed z-30 flex max-w-[calc(100vw-1rem)] flex-wrap items-center gap-0.5 rounded-xl border p-1 shadow-float"
    style={{ top, left: Math.max(8, Math.min(rect.left, window.innerWidth - 360)) }}
    onMouseDown={(event) => event.preventDefault()}
  >
    <button type="button" className={toolClasses} onClick={() => run((chain) => chain.addRowAfter())}><Rows3 size={14} aria-hidden="true" />Add row</button>
    <button type="button" className={toolClasses} onClick={() => run((chain) => chain.addColumnAfter())}><Columns3 size={14} aria-hidden="true" />Add column</button>
    <button type="button" className={toolClasses} onClick={() => run((chain) => chain.deleteRow())}>Remove row</button>
    <button type="button" className={toolClasses} onClick={() => run((chain) => chain.deleteColumn())}>Remove column</button>
    <button type="button" className={toolClasses} onClick={() => run((chain) => chain.toggleHeaderRow())}>Header row</button>
    <button type="button" className={`${toolClasses} text-danger hover:text-danger`} onClick={() => run((chain) => chain.deleteTable())}><Trash2 size={14} aria-hidden="true" />Delete table</button>
  </div>, document.body);
}
