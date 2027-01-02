"use client";

import { NodeSelection } from "@tiptap/pm/state";
import { useCurrentEditor, useEditorState, type Editor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { Bold, Code, Highlighter, Italic, Link2, Strikethrough } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { CommentAction } from "@/components/pages/comments/CommentAction";
import { ProposeDecisionAction } from "@/components/pages/decisions/ProposeDecisionAction";
import { selectionAnchor } from "@/lib/pages/anchors";
import { isAllowedLink } from "@/lib/pages/schema";
import { DraftDecisionAction } from "@/components/intelligence/draft/DraftDecisionAction";
import { selectionBlockIds } from "@/components/intelligence/draft/selection";

// The formatting bar over a selection (knowledge FRD, FR-13, F5): marks, link,
// and the actions other rows add (slot list below). On phones it sits above
// the keyboard (NFR-5). It is a toolbar: one Tab stop, arrows move between
// its buttons, each says whether it is on (aria-pressed) and its shortcut.
// Readers see it too when a row adds an action they may take (Comment).
export type FormatBarProps = {
  workspaceId: string;
  pageId: string;
  // The selected block and text, for the actions below.
  blockId: string | null;
  quote: string;
  isPrivate: boolean;
};

type MarkName = "bold" | "italic" | "strike" | "code" | "highlight";

const MARKS: { name: MarkName; label: string; keys: string; icon: ReactNode }[] = [
  { name: "bold", label: "Bold", keys: "Control+B", icon: <Bold size={15} /> },
  { name: "italic", label: "Italic", keys: "Control+I", icon: <Italic size={15} /> },
  { name: "strike", label: "Strikethrough", keys: "Control+Shift+S", icon: <Strikethrough size={15} /> },
  { name: "code", label: "Code", keys: "Control+E", icon: <Code size={15} /> },
  { name: "highlight", label: "Highlight", keys: "Control+Shift+H", icon: <Highlighter size={15} /> },
];

const toggleMark = (editor: Editor, name: MarkName) => {
  const chain = editor.chain().focus();
  if (name === "bold") chain.toggleBold().run();
  else if (name === "italic") chain.toggleItalic().run();
  else if (name === "strike") chain.toggleStrike().run();
  else if (name === "code") chain.toggleCode().run();
  else chain.toggleHighlight().run();
};

// "example.com" means https://example.com; anything else must already be allowed.
export function normalizeLink(value: string): string | null {
  const href = value.trim();
  if (!href) return null;
  if (isAllowedLink(href)) return href;
  if (/^[\w-]+(\.[\w-]+)+([/?#].*)?$/.test(href)) return `https://${href}`;
  return null;
}

const buttonClasses = "grid size-9 pointer-coarse:size-11 place-items-center rounded-md text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring aria-pressed:bg-surface-active aria-pressed:text-text-primary";

// Phones: the bar docks above the on-screen keyboard (the visual viewport's bottom).
function useKeyboardInset(enabled: boolean) {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    if (!enabled || typeof window === "undefined" || !window.visualViewport) return;
    const viewport = window.visualViewport;
    const update = () => setInset(Math.max(0, window.innerHeight - (viewport.height + viewport.offsetTop)));
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => { viewport.removeEventListener("resize", update); viewport.removeEventListener("scroll", update); };
  }, [enabled]);
  return inset;
}

function usePhone() {
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const query = window.matchMedia("(max-width: 639px)");
    const update = () => setPhone(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return phone;
}

function LinkEditor({ editor, onDone }: { editor: Editor; onDone: () => void }) {
  const inputId = useId();
  const errorId = useId();
  const current = (editor.getAttributes("link").href as string | undefined) ?? "";
  const [value, setValue] = useState(current);
  const [error, setError] = useState<string | null>(null);
  const apply = () => {
    const href = normalizeLink(value);
    if (!value.trim()) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      onDone();
      return;
    }
    if (!href) {
      setError("Links can use http, https or mailto only.");
      return;
    }
    editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    onDone();
  };
  return <form className="flex min-w-0 items-center gap-1.5 px-1" onSubmit={(event) => { event.preventDefault(); apply(); }}>
    <label htmlFor={inputId} className="sr-only">Link address</label>
    <input
      id={inputId}
      autoFocus
      value={value}
      placeholder="Paste or type a link"
      aria-invalid={Boolean(error)}
      aria-describedby={error ? errorId : undefined}
      onChange={(event) => { setValue(event.target.value); setError(null); }}
      onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); editor.commands.focus(); onDone(); } }}
      className="min-h-8 w-56 min-w-0 rounded-md border border-control-border bg-surface px-2 text-sm text-text-primary"
    />
    <button type="submit" className="min-h-9 pointer-coarse:min-h-11 rounded-md bg-brand-action px-2.5 text-xs font-medium text-on-brand-action hover:bg-brand-action-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring">Apply</button>
    {current ? <button type="button" onClick={() => { editor.chain().focus().extendMarkRange("link").unsetLink().run(); onDone(); }} className="min-h-9 pointer-coarse:min-h-11 rounded-md px-2 text-xs text-text-secondary hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring">Remove</button> : null}
    {error ? <p id={errorId} role="alert" className="sr-only">{error}</p> : null}
    {error ? <span aria-hidden="true" className="max-w-40 text-xs text-danger">{error}</span> : null}
  </form>;
}

function Toolbar({ editor, children }: { editor: Editor; children?: ReactNode }) {
  const [linking, setLinking] = useState(false);
  const active = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: current.isActive("bold"),
      italic: current.isActive("italic"),
      strike: current.isActive("strike"),
      code: current.isActive("code"),
      highlight: current.isActive("highlight"),
      link: current.isActive("link"),
      editable: current.isEditable,
    }),
  });
  const bar = useRef<HTMLDivElement>(null);
  // Toolbar pattern: arrows, Home and End move between the buttons.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key) || !(event.target instanceof HTMLButtonElement)) return;
    const buttons = Array.from(bar.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    const index = buttons.indexOf(event.target);
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
    event.preventDefault();
    buttons[next]?.focus();
  };
  if (linking && active.editable) return <div className="flex items-center p-1"><LinkEditor editor={editor} onDone={() => setLinking(false)} /></div>;
  return <div ref={bar} role="toolbar" aria-label="Formatting" aria-orientation="horizontal" onKeyDown={onKeyDown} className="flex items-center gap-0.5 p-1">
    {active.editable ? <>
      {MARKS.map((mark) => <button
        key={mark.name}
        type="button"
        aria-label={mark.label}
        aria-pressed={active[mark.name]}
        aria-keyshortcuts={mark.keys}
        title={mark.label}
        onClick={() => toggleMark(editor, mark.name)}
        className={buttonClasses}
      >{mark.icon}</button>)}
      <button type="button" aria-label="Link" aria-pressed={active.link} title="Link" onClick={() => setLinking(true)} className={buttonClasses}><Link2 size={15} /></button>
    </> : null}
    {children ? <><span aria-hidden="true" className="mx-1 h-5 w-px bg-border-subtle" />{children}</> : null}
  </div>;
}

export function FormatBar({ workspaceId, pageId, blockId, quote, isPrivate }: FormatBarProps) {
  const { editor } = useCurrentEditor();
  const phone = usePhone();
  const inset = useKeyboardInset(phone);
  const show = useEditorState({
    editor,
    selector: ({ editor: current }) => {
      if (!current) return false;
      const { selection } = current.state;
      return current.isFocused && !selection.empty && !(selection instanceof NodeSelection) && !current.isActive("codeBlock");
    },
  });
  // The selection's anchor for Comment (relative positions when collaborating).
  const selected = useEditorState({
    editor,
    selector: ({ editor: current }) => (current && !current.state.selection.empty ? selectionAnchor(current.state) : null),
  });
  const anchor = { start: selected?.anchorStart ?? null, end: selected?.anchorEnd ?? null };
  if (!editor) return null;

  // Actions other rows add, for the selected text.
  const actions = <>
    {/* H4 slots (format bar actions): knowledge rows replace their own placeholder with one line. */}
    <ProposeDecisionAction workspaceId={workspaceId} pageId={pageId} blockId={blockId} quote={quote} isPrivate={isPrivate} />
    <CommentAction pageId={pageId} blockId={blockId} quote={quote} anchorStart={anchor.start} anchorEnd={anchor.end} />
    {/* /H4 slots */}
    {/* H6 slots (format bar actions): intelligence rows fill their own component's body. */}
    {blockId ? <DraftDecisionAction workspaceId={workspaceId} source={{ kind: "selection", id: pageId, blockIds: selectionBlockIds(editor.state, blockId) }} variant="button" /> : null}
    {/* /H6 slots */}
  </>;
  const hasActions = [(actions.props as { children?: ReactNode }).children].flat().some(Boolean);

  if (phone) {
    if (!show || (!editor.isEditable && !hasActions) || typeof document === "undefined") return null;
    return createPortal(<div
      className="glass-float fixed inset-x-2 z-40 rounded-xl border shadow-float"
      style={{ bottom: `calc(${inset}px + 0.5rem + env(safe-area-inset-bottom))` }}
      onMouseDown={(event) => event.preventDefault()}
    >
      <div className="overflow-x-auto"><Toolbar editor={editor}>{hasActions ? actions : null}</Toolbar></div>
    </div>, document.body);
  }

  return <BubbleMenu
    editor={editor}
    updateDelay={120}
    options={{ placement: "top", offset: 8, flip: true, shift: { padding: 8 } }}
    shouldShow={({ editor: current, state }) => {
      const { selection } = state;
      if (selection.empty || selection instanceof NodeSelection || current.isActive("codeBlock")) return false;
      return current.isEditable || hasActions;
    }}
    className="glass-float z-40 rounded-xl border shadow-float"
  >
    <Toolbar editor={editor}>{hasActions ? actions : null}</Toolbar>
  </BubbleMenu>;
}
