import type { JSONContent } from "@tiptap/core";

import { extractTeamHandles } from "../enterprise/team-handles";

import { SNIPPET_MAX, TASK_TEXT_MAX } from "./limits";
import { isBlockType } from "./schema/block-id";

// What the server derives from a page's content (knowledge TDD, "Derive"):
// its text for search, its references (links, embeds, mentions) and its
// to-dos. Pure functions over ProseMirror JSON, so they are unit tested and
// the projections can always be rebuilt from the document (FR-33, FR-67).

type Json = JSONContent;

export type BlockInfo = {
  blockId: string;
  type: string;
  // The block's own inline text (textblocks), or its first paragraph's text
  // (list items and to-dos); "" for containers and atoms.
  text: string;
  depth: number;
  parentBlockId: string | null;
};

export type RefKind = "PAGE_LINK" | "DECISION_EMBED" | "DECISION_LINK" | "DISCUSSION_LINK" | "MENTION";

export type ExtractedReference = {
  blockId: string;
  kind: RefKind;
  targetKey: string;
  targetPageId: string | null;
  targetDecisionId: string | null;
  targetDiscussionId: string | null;
  targetUserId: string | null;
  snippet: string;
};

export type ExtractedTask = {
  blockId: string;
  text: string;
  assigneeId: string | null;
  // An ISO day, "2027-01-15".
  dueOn: string | null;
  checked: boolean;
  decisionId: string | null;
};

const TEXTBLOCKS = new Set(["paragraph", "heading", "codeBlock", "decisionDraft", "detailsSummary"]);
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

const attr = (node: Json, name: string): string | null => {
  const value = node.attrs?.[name];
  return typeof value === "string" && value ? value : null;
};

// Inline content as plain text: mentions as "@Name", dates as written.
export function inlineText(node: Json): string {
  if (node.type === "text") return node.text ?? "";
  if (node.type === "mention") return `@${attr(node, "label") ?? attr(node, "id") ?? ""}`;
  if (node.type === "dateChip") return attr(node, "date") ?? "";
  if (node.type === "hardBreak") return " ";
  return (node.content ?? []).map(inlineText).join("");
}

const firstTextblock = (node: Json) => node.content?.find((child) => child.type && TEXTBLOCKS.has(child.type)) ?? null;

function ownText(node: Json): string {
  if (node.type && TEXTBLOCKS.has(node.type)) return inlineText(node);
  if (node.type === "listItem" || node.type === "taskItem") {
    const first = firstTextblock(node);
    return first ? inlineText(first) : "";
  }
  if (node.type === "image") return attr(node, "caption") ?? attr(node, "alt") ?? "";
  return "";
}

// Every block with an id, in document order.
export function blockList(doc: Json): BlockInfo[] {
  const blocks: BlockInfo[] = [];
  const visit = (node: Json, depth: number, parentBlockId: string | null) => {
    let parent = parentBlockId;
    const blockId = node.type && isBlockType(node.type) ? attr(node, "blockId") : null;
    if (blockId) {
      blocks.push({ blockId, type: node.type!, text: ownText(node), depth, parentBlockId });
      parent = blockId;
    }
    for (const child of node.content ?? []) {
      if (child.type !== "text") visit(child, blockId ? depth + 1 : depth, parent);
    }
  };
  for (const child of doc.content ?? []) visit(child, 0, null);
  return blocks;
}

// The page's text for search and counts: one line per textblock.
export function extractText(doc: Json): { text: string; words: number } {
  const lines: string[] = [];
  const visit = (node: Json) => {
    if (node.type && TEXTBLOCKS.has(node.type)) {
      const line = inlineText(node).trim();
      if (line) lines.push(line);
      return;
    }
    if (node.type === "image") {
      const caption = attr(node, "caption");
      if (caption) lines.push(caption);
    }
    for (const child of node.content ?? []) visit(child);
  };
  visit(doc);
  const text = lines.join("\n");
  const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
  return { text, words };
}

export const snippetOf = (text: string) => {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > SNIPPET_MAX ? `${clean.slice(0, SNIPPET_MAX - 1)}…` : clean;
};

function reference(blockId: string, kind: RefKind, id: string, snippet: string): ExtractedReference {
  const prefix = kind === "PAGE_LINK" ? "page" : kind === "MENTION" ? "user" : kind === "DISCUSSION_LINK" ? "discussion" : kind === "DECISION_EMBED" ? "embed" : "decision";
  return {
    blockId,
    kind,
    targetKey: `${prefix}:${id}`,
    targetPageId: kind === "PAGE_LINK" ? id : null,
    targetDecisionId: kind === "DECISION_EMBED" || kind === "DECISION_LINK" ? id : null,
    targetDiscussionId: kind === "DISCUSSION_LINK" ? id : null,
    targetUserId: kind === "MENTION" ? id : null,
    snippet,
  };
}

const INLINE_REFS: Record<string, { kind: RefKind; attribute: string }> = {
  pageLink: { kind: "PAGE_LINK", attribute: "pageId" },
  decisionChip: { kind: "DECISION_LINK", attribute: "decisionId" },
  discussionChip: { kind: "DISCUSSION_LINK", attribute: "discussionId" },
  mention: { kind: "MENTION", attribute: "id" },
};

// Links, chips, mentions and embeds, each once per block (FR-27, FR-33). An
// inline reference belongs to the innermost block with an id around it.
export function extractReferences(doc: Json): ExtractedReference[] {
  const found = new Map<string, ExtractedReference>();
  const add = (ref: ExtractedReference) => {
    const key = `${ref.blockId}\n${ref.targetKey}`;
    if (!found.has(key)) found.set(key, ref);
  };
  const visit = (node: Json, blockId: string | null, snippet: string) => {
    let currentBlock = blockId;
    let currentSnippet = snippet;
    const ownId = node.type && isBlockType(node.type) ? attr(node, "blockId") : null;
    if (ownId) {
      currentBlock = ownId;
      currentSnippet = snippetOf(ownText(node));
    }
    if (node.type === "decisionEmbed" && ownId) {
      const decisionId = attr(node, "decisionId");
      if (decisionId) add(reference(ownId, "DECISION_EMBED", decisionId, ""));
      return;
    }
    const inline = node.type ? INLINE_REFS[node.type] : undefined;
    if (inline && currentBlock) {
      const id = attr(node, inline.attribute);
      if (id) add(reference(currentBlock, inline.kind, id, currentSnippet));
      return;
    }
    for (const child of node.content ?? []) visit(child, currentBlock, currentSnippet);
  };
  visit(doc, null, "");
  return [...found.values()];
}

// What may be a team's @handle, once per block (H7 FR-10). Teams are written as
// text, so only text counts: a person's mention chip, and code, never do.
export function extractTeamMentions(doc: Json): { blockId: string; handle: string }[] {
  const found = new Map<string, { blockId: string; handle: string }>();
  const plain = (node: Json): string => {
    if (node.type === "text") return node.marks?.some((mark) => mark.type === "code") ? "\uFFFC" : node.text ?? "";
    if (node.type === "hardBreak") return " ";
    return node.content ? node.content.map(plain).join("") : "\uFFFC";
  };
  const visit = (node: Json, blockId: string | null) => {
    const current = (node.type && isBlockType(node.type) ? attr(node, "blockId") : null) ?? blockId;
    if (node.type === "codeBlock") return;
    if (node.type && TEXTBLOCKS.has(node.type)) {
      if (current) for (const handle of extractTeamHandles(plain(node))) found.set(`${current}\n${handle}`, { blockId: current, handle });
      return;
    }
    for (const child of node.content ?? []) visit(child, current);
  };
  visit(doc, null);
  return [...found.values()];
}

// The first mention and the first date chip in a to-do's own line (FR-67);
// nested to-dos are separate items.
export function extractTasks(doc: Json): ExtractedTask[] {
  const tasks: ExtractedTask[] = [];
  const visit = (node: Json) => {
    if (node.type === "taskItem") {
      const blockId = attr(node, "blockId");
      const line = firstTextblock(node);
      if (blockId) {
        let assigneeId: string | null = null;
        let dueOn: string | null = null;
        const scan = (inline: Json) => {
          if (inline.type === "mention" && !assigneeId) assigneeId = attr(inline, "id");
          if (inline.type === "dateChip" && !dueOn) {
            const date = attr(inline, "date");
            if (date && ISO_DAY.test(date)) dueOn = date;
          }
          for (const child of inline.content ?? []) scan(child);
        };
        if (line) scan(line);
        const text = (line ? inlineText(line) : "").replace(/\s+/g, " ").trim();
        tasks.push({
          blockId,
          text: text.length > TASK_TEXT_MAX ? text.slice(0, TASK_TEXT_MAX) : text,
          assigneeId,
          dueOn,
          checked: node.attrs?.checked === true,
          decisionId: attr(node, "decisionId"),
        });
      }
    }
    for (const child of node.content ?? []) visit(child);
  };
  visit(doc);
  return tasks;
}
