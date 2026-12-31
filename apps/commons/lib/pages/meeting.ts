import type { JSONContent } from "@tiptap/core";

import type { DecisionLine } from "@repo/validators/meeting";

import { inlineText } from "./derive";

// Meeting notes to decisions (knowledge FRD, F14; FR-64 to FR-67): which
// lines of a page are decision lines, who attended, and the question a line
// becomes. Pure functions over ProseMirror JSON, shared by the meeting
// service and the tests; the editor's labels use the same prefix rule.

type Json = JSONContent;

// "Decision:", "Decided:" or "Agreed:", any case, after optional spaces (FR-65).
export const DECISION_PREFIX = /^\s*(?:decision|decided|agreed)\s*:\s*/i;
export const QUESTION_MAX = 240;
export const QUOTE_MAX = 1000;

const ATTENDEES_HEADING = /^\s*attendees\b/i;
const ATTENDEES_LINE = /^\s*attendees\s*:/i;

export const isDecisionText = (text: string) => DECISION_PREFIX.test(text);

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

const cap = (text: string, max: number) => (text.length > max ? text.slice(0, max).trimEnd() : text);

// The proposal's question: the line without its prefix, up to 240 characters (FR-66).
export function questionFromLine(text: string): string {
  return cap(squash(text.replace(DECISION_PREFIX, "")), QUESTION_MAX);
}

export type DetectedLine = DecisionLine & {
  // The whole line as written, kept as the decision's source quote.
  quote: string;
};

const attr = (node: Json, name: string): string | null => {
  const value = node.attrs?.[name];
  return typeof value === "string" && value ? value : null;
};

const firstTextblock = (node: Json) => node.content?.find((child) => child.type === "paragraph" || child.type === "heading") ?? null;

// Decision lines in document order (FR-65): every Decision to record block
// with words in it, and every paragraph or list item whose text starts with
// a decision prefix. To-dos are action items, never decision lines. A line
// is already proposed when a decision was proposed from its block
// (`proposed`, by block id) or when an embed follows it.
export function findDecisionLines(doc: Json, proposed: ReadonlyMap<string, string> = new Map()): DetectedLine[] {
  const lines: DetectedLine[] = [];
  const add = (blockId: string, text: string, source: DecisionLine["source"], next: Json | undefined) => {
    const question = questionFromLine(text);
    if (!question) return;
    const embedded = next?.type === "decisionEmbed" ? attr(next, "decisionId") : null;
    lines.push({ blockId, question, source, proposedDecisionId: proposed.get(blockId) ?? embedded, quote: cap(squash(text), QUOTE_MAX) });
  };
  const visit = (node: Json, parentType: string | null, next: Json | undefined) => {
    const blockId = attr(node, "blockId");
    if (node.type === "decisionDraft") {
      if (blockId) add(blockId, inlineText(node), "block", next);
      return;
    }
    if (node.type === "paragraph") {
      // A list item's own line is the list item.
      if (blockId && parentType !== "listItem" && parentType !== "taskItem") {
        const text = inlineText(node);
        if (isDecisionText(text)) add(blockId, text, "prefix", next);
      }
      return;
    }
    if (node.type === "listItem" && blockId) {
      const line = firstTextblock(node);
      const text = line ? inlineText(line) : "";
      if (isDecisionText(text)) add(blockId, text, "prefix", next);
    }
    const children = node.content ?? [];
    children.forEach((child, index) => {
      if (child.type !== "text") visit(child, node.type ?? null, children[index + 1]);
    });
  };
  const top = doc.content ?? [];
  top.forEach((child, index) => visit(child, null, top[index + 1]));
  return lines;
}

const mentionsIn = (node: Json, into: Map<string, string>) => {
  if (node.type === "mention") {
    const id = attr(node, "id");
    if (id && !into.has(id)) into.set(id, attr(node, "label") ?? "");
    return;
  }
  for (const child of node.content ?? []) mentionsIn(child, into);
};

// The people mentioned under an "Attendees" heading (until the next heading),
// or on a line starting "Attendees:" (FR-64, FR-66), in order, once each.
export function findAttendees(doc: Json): { id: string; label: string }[] {
  const found = new Map<string, string>();
  let inSection = false;
  for (const block of doc.content ?? []) {
    if (block.type === "heading") {
      inSection = ATTENDEES_HEADING.test(inlineText(block));
      continue;
    }
    if (inSection || (block.type === "paragraph" && ATTENDEES_LINE.test(inlineText(block)))) mentionsIn(block, found);
  }
  return [...found].map(([id, label]) => ({ id, label }));
}

// The order of blocks in the page, for listing action items as written.
export function blockOrder(doc: Json): Map<string, number> {
  const order = new Map<string, number>();
  const visit = (node: Json) => {
    const blockId = attr(node, "blockId");
    if (blockId && !order.has(blockId)) order.set(blockId, order.size);
    for (const child of node.content ?? []) if (child.type !== "text") visit(child);
  };
  visit(doc);
  return order;
}

// Whether a block is a to-do in the page (FR-68: only to-dos are follow-ups).
export function hasTaskItem(doc: Json, blockId: string): boolean {
  const visit = (node: Json): boolean => {
    if (node.type === "taskItem" && attr(node, "blockId") === blockId) return true;
    return (node.content ?? []).some((child) => child.type !== "text" && visit(child));
  };
  return visit(doc);
}

// Due-date wording shared by the panel, My action items and Needs you.
export type DueState = "overdue" | "today" | "upcoming" | "none";

const DAY_MS = 24 * 60 * 60 * 1000;

// due and today are calendar days at 00:00 UTC (the stored form).
export function dueState(due: Date | string | null, today: Date): DueState {
  if (!due) return "none";
  const diff = new Date(due).getTime() - today.getTime();
  if (diff < 0) return "overdue";
  if (diff < DAY_MS) return "today";
  return "upcoming";
}

export function formatDue(due: Date | string, today: Date): string {
  const date = new Date(due);
  const sameYear = date.getUTCFullYear() === today.getUTCFullYear();
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }), timeZone: "UTC" }).format(date);
}

export function dueLabel(due: Date | string | null, today: Date): string | null {
  if (!due) return null;
  const state = dueState(due, today);
  if (state === "today") return "Due today";
  if (state === "overdue") return `Overdue · ${formatDue(due, today)}`;
  return `Due ${formatDue(due, today)}`;
}

// Today in the viewer's browser, as a calendar day at 00:00 UTC.
export function localToday(now = new Date()): Date {
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
}
