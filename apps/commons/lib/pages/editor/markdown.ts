import type { JSONContent } from "@tiptap/core";

import { isAllowedLink } from "../schema";

// Pasting Markdown (knowledge FRD, FR-14, F5): plain text that looks like
// Markdown becomes page blocks: headings 1 to 3 (deeper ones become 3),
// bulleted, numbered and to-do lists (nested by indentation), quotes, code
// fences with their language, dividers and paragraphs, with bold, italic,
// strike, code, highlight and links inline. Links keep http, https, mailto
// and Commons paths only; anything else stays as its text. The result goes
// through the schema like any paste, so it can hold nothing the page can't.

type Mark = { type: string; attrs?: Record<string, unknown> };

const BLOCK_START = /^(\s*)(#{1,6}\s|[-*+]\s|\d+[.)]\s|>\s?|```|~~~|- \[[ xX]\]\s)/;
const INLINE = /\*\*[^*\n]+\*\*|__[^_\n]+__|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\)|~~[^~\n]+~~|==[^=\n]+==/;

// Whether plain text is worth reading as Markdown rather than as lines.
export function looksLikeMarkdown(text: string): boolean {
  const lines = text.split(/\r?\n/);
  if (lines.some((line) => BLOCK_START.test(line) || /^\s*(---|\*\*\*|___)\s*$/.test(line))) return true;
  return INLINE.test(text);
}

// `prefix` rules capture the character before the match (no lookbehind on
// the ES2017 target), which stays in the text before it.
const INLINE_RULES: { pattern: RegExp; mark?: string; code?: boolean; link?: boolean; prefix?: boolean }[] = [
  { pattern: /`([^`\n]+)`/, code: true },
  { pattern: /\[([^\]\n]+)\]\(([^)\s]+)\)/, link: true },
  { pattern: /\*\*([^\n]+?)\*\*(?!\*)/, mark: "bold" },
  { pattern: /__([^_\n]+?)__/, mark: "bold" },
  { pattern: /~~([^~\n]+?)~~/, mark: "strike" },
  { pattern: /==([^=\n]+?)==/, mark: "highlight" },
  { pattern: /(^|[^*\w])\*([^*\n]+?)\*(?![*\w])/, mark: "italic", prefix: true },
  { pattern: /(^|[^_\w])_([^_\n]+?)_(?![_\w])/, mark: "italic", prefix: true },
];

function text(value: string, marks: Mark[]): JSONContent[] {
  if (!value) return [];
  return [{ type: "text", text: value, ...(marks.length ? { marks: marks.map((mark) => ({ ...mark })) } : {}) }];
}

export function parseInline(source: string, marks: Mark[] = []): JSONContent[] {
  let best: { index: number; length: number; rule: (typeof INLINE_RULES)[number]; match: RegExpExecArray } | null = null;
  for (const rule of INLINE_RULES) {
    const match = rule.pattern.exec(source);
    if (!match) continue;
    const lead = rule.prefix ? match[1]!.length : 0;
    const index = match.index + lead;
    if (!best || index < best.index) best = { index, length: match[0].length - lead, rule, match };
  }
  if (!best) return text(source, marks);
  const before = source.slice(0, best.index);
  const after = source.slice(best.index + best.length);
  const inner = (best.rule.prefix ? best.match[2] : best.match[1]) ?? "";
  let middle: JSONContent[];
  if (best.rule.code) middle = text(inner, [...marks, { type: "code" }]);
  else if (best.rule.link) {
    const href = best.match[2] ?? "";
    middle = isAllowedLink(href) ? parseInline(inner, [...marks, { type: "link", attrs: { href } }]) : parseInline(inner, marks);
  } else middle = parseInline(inner, [...marks, { type: best.rule.mark! }]);
  return [...text(before, marks), ...middle, ...parseInline(after, marks)];
}

const paragraph = (value: string): JSONContent => {
  const content = parseInline(value.trim());
  return content.length ? { type: "paragraph", content } : { type: "paragraph" };
};

type ListLine = { indent: number; kind: "bullet" | "ordered" | "task"; checked: boolean; text: string };

function listLine(line: string): ListLine | null {
  const task = /^(\s*)[-*+]\s\[([ xX])\]\s+(.*)$/.exec(line);
  if (task) return { indent: task[1]!.length, kind: "task", checked: task[2] !== " ", text: task[3]! };
  const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(line);
  if (bullet) return { indent: bullet[1]!.length, kind: "bullet", checked: false, text: bullet[2]! };
  const ordered = /^(\s*)\d+[.)]\s+(.*)$/.exec(line);
  if (ordered) return { indent: ordered[1]!.length, kind: "ordered", checked: false, text: ordered[2]! };
  return null;
}

const LIST_TYPE = { bullet: "bulletList", ordered: "orderedList", task: "taskList" } as const;

// Lines of one list (and its nested lists) into list nodes.
function buildList(lines: ListLine[]): JSONContent[] {
  const lists: JSONContent[] = [];
  let index = 0;
  while (index < lines.length) {
    const first = lines[index]!;
    const items: JSONContent[] = [];
    while (index < lines.length && lines[index]!.indent === first.indent && lines[index]!.kind === first.kind) {
      const line = lines[index]!;
      index += 1;
      const nested: ListLine[] = [];
      while (index < lines.length && lines[index]!.indent > first.indent) {
        nested.push(lines[index]!);
        index += 1;
      }
      const content: JSONContent[] = [paragraph(line.text), ...(nested.length ? buildList(nested) : [])];
      items.push(line.kind === "task" ? { type: "taskItem", attrs: { checked: line.checked }, content } : { type: "listItem", content });
    }
    if (!items.length) {
      // A deeper line with no parent at its level: start a list at its own level.
      const orphan = lines[index]!;
      lines = [...lines.slice(0, index), { ...orphan, indent: first.indent }, ...lines.slice(index + 1)];
      continue;
    }
    lists.push({ type: LIST_TYPE[first.kind], content: items });
  }
  return lists;
}

export function markdownToPageJson(source: string): JSONContent {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: JSONContent[] = [];
  let index = 0;
  let paragraphLines: string[] = [];
  const endParagraph = () => {
    if (paragraphLines.length) blocks.push(paragraph(paragraphLines.join(" ")));
    paragraphLines = [];
  };

  while (index < lines.length) {
    const line = lines[index]!;
    const fence = /^\s*(```|~~~)\s*([\w+#.-]*)\s*$/.exec(line);
    if (fence) {
      endParagraph();
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index]!.trim().startsWith(fence[1]!)) {
        code.push(lines[index]!);
        index += 1;
      }
      index += 1;
      const body = code.join("\n");
      blocks.push({ type: "codeBlock", attrs: { language: fence[2] || null }, ...(body ? { content: [{ type: "text", text: body }] } : {}) });
      continue;
    }
    if (!line.trim()) { endParagraph(); index += 1; continue; }
    if (/^\s*(---|\*\*\*|___)\s*$/.test(line)) { endParagraph(); blocks.push({ type: "horizontalRule" }); index += 1; continue; }
    const heading = /^\s*(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      endParagraph();
      const content = parseInline(heading[2]!.replace(/\s+#+\s*$/, "").trim());
      blocks.push({ type: "heading", attrs: { level: Math.min(3, heading[1]!.length) }, ...(content.length ? { content } : {}) });
      index += 1;
      continue;
    }
    if (/^\s*>/.test(line)) {
      endParagraph();
      const quoted: string[] = [];
      while (index < lines.length && /^\s*>/.test(lines[index]!)) {
        quoted.push(lines[index]!.replace(/^\s*>\s?/, ""));
        index += 1;
      }
      const inner = markdownToPageJson(quoted.join("\n")).content ?? [];
      blocks.push({ type: "blockquote", content: inner.length ? inner : [{ type: "paragraph" }] });
      continue;
    }
    if (listLine(line)) {
      endParagraph();
      const items: ListLine[] = [];
      while (index < lines.length && listLine(lines[index]!)) {
        items.push(listLine(lines[index]!)!);
        index += 1;
      }
      blocks.push(...buildList(items));
      continue;
    }
    paragraphLines.push(line);
    index += 1;
  }
  endParagraph();
  return { type: "doc", content: blocks.length ? blocks : [{ type: "paragraph" }] };
}
