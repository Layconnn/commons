import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

import { dueState, localToday } from "@/lib/pages/meeting";

import { chipElement, chipGroup, type ChipTone } from "./editor-chips";

// Owner and due-date chips on to-dos (knowledge FRD, F14 step 2; FR-67,
// FR-68). The owner (the first mention) and the due date (the first date
// chip) are already chips in the line; this adds what the line cannot say
// itself: "No owner", "Due today" or "Overdue", and "Follow-up" when the
// to-do is linked to a decision. "Former owner" needs membership, so the
// meeting panel and My action items show it. Decorations only.

export type TaskChipSpec = {
  // The end of the to-do's first line.
  at: number;
  chips: { text: string; tone: ChipTone }[];
};

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function taskChipSpecs(doc: PMNode, today = localToday()): TaskChipSpec[] {
  const specs: TaskChipSpec[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "taskItem") return true;
    const line = node.firstChild;
    if (!line?.isTextblock) return true;
    let owner = false;
    let due: string | null = null;
    for (let index = 0; index < line.childCount; index += 1) {
      const inline = line.child(index);
      if (inline.type.name === "mention") owner = true;
      const date: unknown = inline.type.name === "dateChip" ? inline.attrs.date : null;
      if (!due && typeof date === "string" && ISO_DAY.test(date)) due = date;
    }
    const checked = node.attrs.checked === true;
    const chips: TaskChipSpec["chips"] = [];
    if (!checked && !owner) chips.push({ text: "No owner", tone: "neutral" });
    if (!checked && due) {
      const state = dueState(new Date(`${due}T00:00:00.000Z`), today);
      if (state === "overdue") chips.push({ text: "Overdue", tone: "attention" });
      if (state === "today") chips.push({ text: "Due today", tone: "attention" });
    }
    if (typeof node.attrs.decisionId === "string" && node.attrs.decisionId) chips.push({ text: "Follow-up", tone: "brand" });
    // pos + 1 enters the to-do; the line's content ends one before its close.
    if (chips.length) specs.push({ at: pos + 1 + line.nodeSize - 1, chips });
    return true;
  });
  return specs;
}

function decorations(doc: PMNode): DecorationSet {
  return DecorationSet.create(doc, taskChipSpecs(doc).map((spec) => Decoration.widget(
    spec.at,
    () => chipGroup(spec.chips.map((chip) => chipElement(chip.text, chip.tone))),
    { side: 1, ignoreSelection: true, key: `task-chips-${spec.chips.map((chip) => chip.text).join("|")}` },
  )));
}

const taskChipsKey = new PluginKey<DecorationSet>("taskChips");

export const TaskChips = Extension.create({
  name: "taskChips",
  addProseMirrorPlugins() {
    return [new Plugin<DecorationSet>({
      key: taskChipsKey,
      state: {
        init: (_config, state) => decorations(state.doc),
        apply: (tr, previous) => (tr.docChanged ? decorations(tr.doc) : previous),
      },
      props: { decorations: (state) => taskChipsKey.getState(state) },
    })];
  },
});
