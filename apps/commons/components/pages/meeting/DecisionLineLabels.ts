import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

import { isDecisionText } from "@/lib/pages/meeting";

import { chipElement } from "./editor-chips";

// "Decision" labels on decision lines (knowledge FRD, FR-65): decorations on
// Decision to record blocks and on paragraphs and list items starting
// "Decision:", "Decided:" or "Agreed:" (the rule in lib/pages/meeting.ts).
// A line an embed already follows reads "Decision · proposed". Decorations
// only: the labels are never part of the page's content.

export type DecisionLineMark = {
  // Where the label goes: the start of the line's text.
  at: number;
  proposed: boolean;
};

// Words, or an inline node such as a mention.
const hasContent = (node: PMNode) => node.textContent.trim().length > 0 || node.content.size > node.textContent.length;

// Decision lines in a ProseMirror document, in order.
export function decisionLineMarks(doc: PMNode): DecisionLineMark[] {
  const marks: DecisionLineMark[] = [];
  const walk = (parent: PMNode, start: number) => {
    parent.forEach((child, offset, index) => {
      const pos = start + offset;
      const next = index + 1 < parent.childCount ? parent.child(index + 1) : null;
      const proposed = next?.type.name === "decisionEmbed";
      const name = child.type.name;
      if (name === "decisionDraft") {
        if (hasContent(child)) marks.push({ at: pos + 1, proposed });
        return;
      }
      if (name === "paragraph") {
        const inItem = parent.type.name === "listItem" || parent.type.name === "taskItem";
        if (!inItem && isDecisionText(child.textContent)) marks.push({ at: pos + 1, proposed });
        return;
      }
      if (name === "listItem") {
        const first = child.firstChild;
        if (first?.isTextblock && isDecisionText(first.textContent)) marks.push({ at: pos + 2, proposed });
      }
      if (!child.isLeaf && !child.isTextblock) walk(child, pos + 1);
    });
  };
  walk(doc, 0);
  return marks;
}

function decorations(doc: PMNode): DecorationSet {
  return DecorationSet.create(doc, decisionLineMarks(doc).map((mark) => Decoration.widget(
    mark.at,
    () => chipElement(mark.proposed ? "Decision · proposed" : "Decision", "brand", mark.proposed ? "Proposed from these notes" : "A decision line: propose it from From these notes"),
    { side: -1, ignoreSelection: true, key: `decision-line-${mark.proposed ? "p" : "o"}` },
  )));
}

const decisionLinesKey = new PluginKey<DecorationSet>("decisionLineLabels");

export const decisionLineLabels = Extension.create({
  name: "decisionLineLabels",
  addProseMirrorPlugins() {
    return [new Plugin<DecorationSet>({
      key: decisionLinesKey,
      state: {
        init: (_config, state) => decorations(state.doc),
        apply: (tr, previous) => (tr.docChanged ? decorations(tr.doc) : previous),
      },
      props: { decorations: (state) => decisionLinesKey.getState(state) },
    })];
  },
});
