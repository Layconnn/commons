import { Extension } from "@tiptap/core";

// Collaborators' carets and selections (knowledge FRD, FR-54): Tiptap's
// CollaborationCaret on the page's awareness, a name label in a colour with
// 3:1 contrast in both themes, hidden from assistive technology.
//
// Cross-row stub (row 1): row 9 replaces the body. Until then it adds nothing.
export const carets = Extension.create({ name: "pageCarets" });
