import type { AnyExtension } from "@tiptap/core";

import { decisionNodeViews } from "@/components/pages/decisions/node-views";
import { decisionLineLabels } from "@/components/pages/meeting/DecisionLineLabels";
import { TaskChips } from "@/components/pages/meeting/TaskChips";

import { schemaExtensions } from "../schema";
import { carets, type CaretsOptions } from "./carets";

// The editor's extensions (knowledge TDD, Client): the shared schema
// (lib/pages/schema, the same one the server validates against) plus node
// views, keymaps and the plugins other rows add through the slot list below.
//
// Row 1 ships the schema extensions only; row 3 owns this file after row 1
// (Collaboration on the provider's document, slash menu, keymap, node views)
// and keeps the slot list.
export type EditorExtensionOptions = {
  workspaceId: string;
  pageId: string;
  editable: boolean;
};

export function editorExtensions(options: EditorExtensionOptions): AnyExtension[] {
  void options;
  return [
    ...schemaExtensions,
    // H4 slots (editor extensions): knowledge rows replace their own placeholder with one line.
    decisionNodeViews(options),
    // H4 row 6: commentHighlights,
    carets.configure({ pageId: options.pageId, doc: (options as { doc?: CaretsOptions["doc"] }).doc ?? null }), // H4 row 9
    decisionLineLabels, TaskChips,
    // /H4 slots
  ];
}
