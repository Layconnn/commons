import { Extension } from "@tiptap/core";

// "Decision" labels on decision lines (knowledge FRD, FR-65): decorations on
// Decision to record blocks and on lines starting "Decision:", "Decided:" or
// "Agreed:" that no embed follows yet (detection in lib/pages/meeting.ts).
//
// Cross-row stub (row 1): row 11 replaces the body. Until then it adds nothing.
export const decisionLineLabels = Extension.create({ name: "decisionLineLabels" });
