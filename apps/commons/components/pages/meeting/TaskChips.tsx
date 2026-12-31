import { Extension } from "@tiptap/core";

// Owner and due-date chips on to-dos (knowledge FRD, FR-67, FR-68): "No owner",
// the owner (or "Former owner"), the due date and "Follow-up for", as editor
// decorations with node views.
//
// Cross-row stub (row 1): row 11 replaces the body. Until then it adds nothing.
export const TaskChips = Extension.create({ name: "taskChips" });
