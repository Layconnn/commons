import { Extension } from "@tiptap/core";

// Comment highlights (knowledge FRD, FR-34, FR-37): decorations over each open
// thread's range, resolved from its Yjs relative positions (lib/pages/anchors.ts),
// never marks in the document.
//
// Cross-row stub (row 1): row 6 replaces the body. Until then it adds nothing.
export const commentHighlights = Extension.create({ name: "commentHighlights" });
