import { Extension } from "@tiptap/core";
import type { DecorationAttrs } from "@tiptap/pm/view";
import { yCursorPlugin } from "@tiptap/y-tiptap";
import type * as Y from "yjs";

import { presenceColor } from "../labels";
import { pageAwareness, type AwarenessState } from "../sync/awareness";

// Collaborators' carets and selections (knowledge FRD, FR-54): the y-tiptap
// cursor plugin (what Tiptap's CollaborationCaret wraps) on the page's
// awareness (lib/pages/sync/awareness.ts), so the header and the carets read
// the same people. Each caret carries a name label; the colour comes from the
// member id (lib/pages/labels.ts PRESENCE_COLORS, 3:1 against the page in both
// themes, white label text) and never from the message. Carets and labels are
// decoration only: hidden from assistive technology, never selectable, and
// they don't catch the pointer. Only people editing show a caret; viewers
// show in "who is here". Nothing shows while polling (FR-58): the transport
// never connects the awareness then.
//
// The editor adds it configured for its page and document:
//   carets.configure({ pageId, doc })

export type CaretsOptions = {
  pageId: string;
  // The page's Y.Doc, the one Collaboration binds to the editor.
  doc: Y.Doc | null;
};

type CaretUser = { name: string; color: string; id?: string };

function caretColor(user: CaretUser): string {
  return user.id ? presenceColor(user.id) : "#57534e";
}

// The caret: a 2px bar in the member's colour with their name above it.
export function caretElement(user: CaretUser): HTMLElement {
  const color = caretColor(user);
  const caret = document.createElement("span");
  caret.className = "page-caret";
  caret.setAttribute("aria-hidden", "true");
  caret.setAttribute("contenteditable", "false");
  caret.setAttribute("data-caret-user", user.name);
  caret.style.cssText = `position:relative;margin-inline:-1px;border-left:2px solid ${color};word-break:normal;pointer-events:none;user-select:none;`;
  const label = document.createElement("span");
  label.className = "page-caret-label";
  // Hidden on its own too, so no screen reader reads a name inside the paragraph.
  label.setAttribute("aria-hidden", "true");
  label.textContent = user.name;
  label.style.cssText = `position:absolute;bottom:100%;left:-2px;z-index:1;max-width:12rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border-radius:4px 4px 4px 0;padding:1px 6px;background:${color};color:#ffffff;font:600 11px/1.35 var(--font-sans, ui-sans-serif, system-ui, sans-serif);letter-spacing:0;pointer-events:none;user-select:none;`;
  // Word joiners keep the caret on the same line as the text around it.
  caret.append(document.createTextNode("⁠"), label, document.createTextNode("⁠"));
  return caret;
}

// A selection: the member's colour at low opacity behind the text.
export function selectionAttrs(user: CaretUser): DecorationAttrs {
  return { class: "page-caret-selection", style: `background-color:${caretColor(user)}33;` };
}

// Others who are editing, with a name (viewers have no caret).
export function showsCaret(ownClientId: number, clientId: number, state: unknown): boolean {
  if (ownClientId === clientId || !state || typeof state !== "object") return false;
  const { user, mode } = state as AwarenessState;
  return mode === "edit" && typeof user?.id === "string" && typeof user.name === "string";
}

export const carets = Extension.create<CaretsOptions>({
  name: "pageCarets",

  addOptions() {
    return { pageId: "", doc: null };
  },

  addProseMirrorPlugins() {
    const { pageId, doc } = this.options;
    if (!pageId || !doc) return [];
    const awareness = pageAwareness(pageId).bind(doc);
    return [yCursorPlugin(awareness, {
      awarenessStateFilter: showsCaret,
      cursorBuilder: (user) => caretElement(user as CaretUser),
      selectionBuilder: (user) => selectionAttrs(user as CaretUser),
    })];
  },

  onDestroy() {
    const { pageId, doc } = this.options;
    if (pageId && doc) pageAwareness(pageId).unbind(doc);
  },
});
