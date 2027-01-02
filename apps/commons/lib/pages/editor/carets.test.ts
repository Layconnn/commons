import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import * as Y from "yjs";

import { presenceColor } from "../labels";
import { schemaExtensions } from "../schema";
import { pageAwareness, resetPageAwarenessForTests } from "../sync/awareness";
import { editorExtensions } from "./extensions";
import { caretElement, carets, selectionAttrs, showsCaret } from "./carets";
import { SuggestionHub } from "./suggestions";

// Collaborators' carets (knowledge FRD, FR-54).

afterEach(() => resetPageAwarenessForTests());

describe("carets", () => {
  it("draws a name label in the member's colour, hidden from assistive technology", () => {
    const caret = caretElement({ id: "cu_ada", name: "Ada Lovelace", color: "#ff00ff" });
    expect(caret.getAttribute("aria-hidden")).toBe("true");
    expect(caret.getAttribute("contenteditable")).toBe("false");
    expect(caret.textContent).toContain("Ada Lovelace");
    const label = caret.querySelector(".page-caret-label") as HTMLElement;
    expect(label.getAttribute("aria-hidden")).toBe("true");
    // The colour comes from the member id, never from the message.
    expect(label.style.background).toContain(hexToRgb(presenceColor("cu_ada")));
    expect(label.style.color).toBe("rgb(255, 255, 255)");
    expect(caret.style.pointerEvents).toBe("none");
    expect(selectionAttrs({ id: "cu_ada", name: "Ada", color: "#ff00ff" }).style).toContain(presenceColor("cu_ada"));
  });

  it("shows only others who are editing", () => {
    expect(showsCaret(1, 2, { user: { id: "cu_ada", name: "Ada" }, mode: "edit" })).toBe(true);
    expect(showsCaret(1, 2, { user: { id: "cu_ada", name: "Ada" }, mode: "view" })).toBe(false);
    expect(showsCaret(1, 1, { user: { id: "cu_ada", name: "Ada" }, mode: "edit" })).toBe(false);
    expect(showsCaret(1, 2, { mode: "edit" })).toBe(false);
    expect(showsCaret(1, 2, null)).toBe(false);
  });

  it("binds the page's awareness to the editor's document, and lets it go with the editor", () => {
    const doc = new Y.Doc();
    const editor = new Editor({ extensions: editorExtensions({ workspaceId: "cw1", pageId: "cp1", editable: true, doc, suggestions: new SuggestionHub() }) });
    const awareness = pageAwareness("cp1").awareness;
    expect(awareness?.doc).toBe(doc);
    editor.destroy();
    expect(pageAwareness("cp1").awareness).toBeNull();
  });

  it("adds nothing without a document", () => {
    const editor = new Editor({ extensions: [...schemaExtensions, carets.configure({ pageId: "cp2", doc: null })] });
    expect(pageAwareness("cp2").awareness).toBeNull();
    editor.destroy();
    expect(carets.name).toBe("pageCarets");
  });
});

function hexToRgb(hex: string): string {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgb(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255})`;
}
