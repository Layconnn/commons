import type { Mark } from "@tiptap/pm/model";

import { markdownToPageJson, parseInline } from "../pages/editor/markdown";
import { getPageSchema, parsePageJson, withFreshBlockIds, type PageJson } from "../pages/schema";
import { codeLines, itemKeyOf, outsideCode } from "./markdown-text";

// An imported Markdown file as page content (H7 FRD, FR-50; TDD, Imports):
// the same conversion as pasting Markdown, plus tables, backslash escapes and
// links to other imported items. The result always fits the page schema; a
// file that can't be converted keeps its text in a code block, so an import
// never stops at one page.

// Paragraphs are read in one pass per mark: a file without blank lines is cut
// into paragraphs of about this many characters.
const PARAGRAPH_MAX = 8_000;
const LONG_LINE = new RegExp(`[\\s\\S]{1,${PARAGRAPH_MAX / 2}}`, "gu");

const ESCAPABLE = "\\`*_[]<>~|#+-.!(){}";
// Escaped characters wait as private-use ones while Markdown is read.
const HELD = 0xe900;
const hold = (source: string) => outsideCode(source, (line) => line.replace(/\\([\\`*_[\]<>~|#+\-.!(){}])/g, (_, char: string) => String.fromCharCode(HELD + ESCAPABLE.indexOf(char))));
const release = (text: string) => text.replace(/[\ue900-\ue913]/g, (char) => ESCAPABLE[char.charCodeAt(0) - HELD] ?? char);

const DIVIDER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const isTableRow = (line: string | undefined) => line !== undefined && line.includes("|") && Boolean(line.trim());

const cellsOf = (line: string) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());

function table(lines: string[]): PageJson {
  const rows = [lines[0]!, ...lines.slice(2)].map(cellsOf);
  const width = Math.max(1, rows[0]!.length);
  return {
    type: "table",
    content: rows.map((cells, row) => ({
      type: "tableRow",
      content: Array.from({ length: width }, (_, column) => ({
        type: row ? "tableCell" : "tableHeader",
        content: (cells[column] ?? "").split(/<br\s*\/?>/i).map((text) => {
          const content = parseInline(text.trim());
          return { type: "paragraph", ...(content.length ? { content } : {}) };
        }),
      })),
    })),
  };
}

function toBlocks(source: string): PageJson[] {
  const lines = hold(source).split("\n");
  const code = codeLines(lines);
  const blocks: PageJson[] = [];
  let text: string[] = [];
  // Characters since the last blank line.
  let run = 0;
  const flush = () => {
    if (text.some((line) => line.trim())) blocks.push(...(markdownToPageJson(text.join("\n")).content ?? []));
    text = [];
    run = 0;
  };
  // A paragraph that runs on for too long is broken with blank lines.
  const addText = (line: string) => {
    if (!line.trim()) run = 0;
    for (const piece of line.length > PARAGRAPH_MAX ? line.match(LONG_LINE) ?? [] : [line]) {
      if (run + piece.length > PARAGRAPH_MAX) {
        if (run) text.push("");
        run = 0;
      }
      run += piece.length;
      text.push(piece);
    }
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (!code[index] && isTableRow(line) && isTableRow(lines[index + 1]) && DIVIDER.test(lines[index + 1]!)) {
      flush();
      const rows = [line, lines[index + 1]!];
      index += 2;
      while (isTableRow(lines[index]) && !code[index]) rows.push(lines[index++]!);
      index -= 1;
      blocks.push(table(rows));
    } else if (code[index]) text.push(line);
    else addText(line);
  }
  flush();
  return blocks;
}

// Marks the schema accepts together, in its order: code stands alone, except
// that a link keeps its address and gives up the code.
function fittingMarks(marks: NonNullable<PageJson["marks"]>): NonNullable<PageJson["marks"]> {
  const kept = marks.some((mark) => mark.type === "link") ? marks.filter((mark) => mark.type !== "code")
    : marks.some((mark) => mark.type === "code") ? marks.filter((mark) => mark.type === "code") : marks;
  const schema = getPageSchema();
  const set = kept.reduce<readonly Mark[]>((all, mark) => (all.some((have) => have.type.name === mark.type) ? all : schema.mark(mark.type, mark.attrs).addToSet(all)), []);
  return set.map((mark) => mark.toJSON() as { type: string; attrs?: Record<string, unknown> });
}

// Text as the schema wants it, and item links as page links. A link whose
// words have several marks is one page link.
function settle(node: PageJson, resolve: (key: string) => string | null): PageJson {
  if (!node.content) return node;
  const content: PageJson[] = [];
  let lastLink: string | null = null;
  for (const child of node.content) {
    if (child.type !== "text") {
      lastLink = null;
      content.push(settle(child, resolve));
      continue;
    }
    const text = release(child.text ?? "");
    if (!text) continue;
    const href = child.marks?.find((mark) => mark.type === "link")?.attrs?.href as string | undefined;
    const key = href ? itemKeyOf(release(href)) : null;
    if (href && key) {
      if (lastLink === href) continue;
      const pageId = resolve(key);
      if (pageId) {
        lastLink = href;
        content.push({ type: "pageLink", attrs: { pageId } });
        continue;
      }
    }
    lastLink = null;
    const marks = (child.marks ?? []).filter((mark) => !(mark.type === "link" && key)).map((mark) => (mark.type === "link" ? { ...mark, attrs: { ...mark.attrs, href: release(String(mark.attrs?.href ?? "")) } } : mark));
    content.push({ type: "text", text, ...(marks.length ? { marks: fittingMarks(marks) } : {}) });
  }
  return { ...node, content: content.length ? content : undefined };
}

export const plainPage = (markdown: string): PageJson => withFreshBlockIds({
  type: "doc",
  content: [markdown ? { type: "codeBlock", attrs: { language: null }, content: [{ type: "text", text: markdown }] } : { type: "paragraph" }],
});

// resolve names the page an item link opens, or null to keep its words.
export function importedPageJson(markdown: string, resolve: (key: string) => string | null): { json: PageJson; converted: boolean } {
  try {
    const blocks = toBlocks(markdown);
    const json = withFreshBlockIds(settle({ type: "doc", content: blocks.length ? blocks : [{ type: "paragraph" }] }, resolve));
    parsePageJson(json);
    return { json, converted: true };
  } catch {
    return { json: plainPage(markdown), converted: false };
  }
}
