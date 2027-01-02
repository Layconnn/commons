import type { JSONContent } from "@tiptap/core";

// A page as Markdown (knowledge FRD, FR-74; TDD, row 12): "Export as
// Markdown" from a page's menu and the pages in an account export. The page
// content is ProseMirror JSON in the page schema (lib/pages/schema); this
// walks it into GitHub-flavoured Markdown with YAML front matter (title,
// location, access, created, last edited). Chips and embeds name their
// target only when the caller resolves it for the reader: a page, decision
// or discussion the reader cannot open reads as unavailable, never by its
// title (NFR-2). Pure, so it is unit tested and runs on the server only
// where it is used.

type Json = JSONContent;

export type MarkdownTarget = { title: string; href: string };

// What the caller lets the export name (each returns null when the reader
// cannot see the target, or it is gone).
export type MarkdownLinks = {
  page?: (pageId: string) => MarkdownTarget | null;
  decision?: (decisionId: string) => (MarkdownTarget & { status?: string | null }) | null;
  discussion?: (discussionId: string) => MarkdownTarget | null;
  file?: (attachmentId: string) => MarkdownTarget | null;
};

export type PageFrontMatter = {
  title: string;
  // "Workspace / Parent page / This page's parent".
  location: string;
  access: string;
  created: Date | string;
  lastEdited: Date | string | null;
};

export const UNAVAILABLE = {
  page: "a page you can't open",
  decision: "a decision you can't open",
  discussion: "a discussion you can't open",
  file: "File unavailable",
} as const;

const attr = (node: Json, name: string): string | null => {
  const value = node.attrs?.[name];
  return typeof value === "string" && value ? value : null;
};

const iso = (value: Date | string | null) => (value === null ? null : new Date(value).toISOString());

// A YAML double-quoted scalar: JSON's escapes are valid YAML.
const yamlString = (value: string) => JSON.stringify(value);

export function frontMatter(meta: PageFrontMatter): string {
  const lastEdited = iso(meta.lastEdited);
  return [
    "---",
    `title: ${yamlString(meta.title)}`,
    `location: ${yamlString(meta.location)}`,
    `access: ${yamlString(meta.access)}`,
    `created: ${iso(meta.created)}`,
    `lastEdited: ${lastEdited ?? "null"}`,
    "---",
  ].join("\n");
}

// Characters Markdown would read as syntax, escaped wherever they appear.
const INLINE_SPECIALS = /[\\`*_[\]<>~|]/g;
// Line starts Markdown would read as a heading, list or quote.
const LINE_START = /^(\s*)(#{1,6}(?=\s|$)|[-+](?=\s)|\d+(?=[.)]\s))/;

export function escapeMarkdown(text: string): string {
  return text.replace(INLINE_SPECIALS, "\\$&");
}

function escapeLineStarts(text: string): string {
  return text.split("\n").map((line) => line.replace(LINE_START, "$1\\$2")).join("\n");
}

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// A link destination: spaces and parentheses percent-encoded so it stays one token.
const destination = (href: string) => href.replace(/[()\s]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
const link = (text: string, href: string) => `[${text}](${destination(href)})`;

// Emphasis must hug the words: spaces move outside the markers.
function wrap(text: string, marker: string): string {
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
  return match[2] ? `${match[1]}${marker}${match[2]}${marker}${match[3]}` : text;
}

function textNode(node: Json): string {
  const raw = node.text ?? "";
  const marks = node.marks ?? [];
  const has = (type: string) => marks.some((mark) => mark.type === type);
  let out: string;
  if (has("code")) {
    // A code span's fence is longer than any run of backticks inside it.
    const longest = Math.max(0, ...(raw.match(/`+/g) ?? []).map((run) => run.length));
    const fence = "`".repeat(longest + 1);
    const pad = raw.startsWith("`") || raw.endsWith("`") ? " " : "";
    out = `${fence}${pad}${raw}${pad}${fence}`;
  } else {
    out = escapeMarkdown(raw);
  }
  if (has("strike")) out = wrap(out, "~~");
  if (has("italic")) out = wrap(out, "_");
  if (has("bold")) out = wrap(out, "**");
  const href = marks.find((mark) => mark.type === "link")?.attrs?.href;
  if (typeof href === "string" && href) out = link(out, href);
  return out;
}

function target(found: MarkdownTarget | null | undefined, fallback: string): string {
  return found ? link(escapeMarkdown(found.title || "Untitled"), found.href) : `_${fallback}_`;
}

function inline(node: Json, links: MarkdownLinks): string {
  if (node.type === "text") return textNode(node);
  if (node.type === "hardBreak") return "\\\n";
  if (node.type === "mention") return escapeMarkdown(`@${attr(node, "label") ?? attr(node, "id") ?? ""}`);
  if (node.type === "dateChip") return escapeMarkdown(attr(node, "date") ?? "");
  if (node.type === "pageLink") {
    const id = attr(node, "pageId");
    return target(id ? links.page?.(id) : null, UNAVAILABLE.page);
  }
  if (node.type === "decisionChip") {
    const id = attr(node, "decisionId");
    return target(id ? links.decision?.(id) : null, UNAVAILABLE.decision);
  }
  if (node.type === "discussionChip") {
    const id = attr(node, "discussionId");
    return target(id ? links.discussion?.(id) : null, UNAVAILABLE.discussion);
  }
  return (node.content ?? []).map((child) => inline(child, links)).join("");
}

const inlineContent = (node: Json, links: MarkdownLinks) => escapeLineStarts((node.content ?? []).map((child) => inline(child, links)).join(""));

// Plain words of a node (summaries, table cells): no block syntax.
function plainText(node: Json): string {
  if (node.type === "text") return node.text ?? "";
  if (node.type === "mention") return `@${attr(node, "label") ?? ""}`;
  if (node.type === "dateChip") return attr(node, "date") ?? "";
  if (node.type === "hardBreak") return " ";
  return (node.content ?? []).map(plainText).join("");
}

const indent = (text: string, prefix: string) => text.split("\n").map((line) => (line ? `${prefix}${line}` : line)).join("\n");

// A list item: the marker on its first line, the rest indented under it.
function listItem(node: Json, marker: string, links: MarkdownLinks): string {
  const body = blocks(node.content ?? [], links, "\n") || "";
  const pad = " ".repeat(marker.length);
  const [first = "", ...rest] = body.split("\n");
  return [`${marker}${first}`, ...rest.map((line) => (line ? `${pad}${line}` : line))].join("\n");
}

function table(node: Json, links: MarkdownLinks): string {
  const rows = (node.content ?? []).map((row) => (row.content ?? []).map((cell) => {
    const lines = (cell.content ?? []).map((paragraph) => (paragraph.content ?? []).map((child) => inline(child, links)).join("").replace(/\n/g, " "));
    return lines.filter(Boolean).join("<br>");
  }));
  if (!rows.length) return "";
  const width = Math.max(...rows.map((row) => row.length), 1);
  const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, index) => cells[index] ?? "").join(" | ")} |`;
  const [head, ...body] = rows;
  return [line(head!), `| ${Array.from({ length: width }, () => "---").join(" | ")} |`, ...body.map(line)].join("\n");
}

function codeBlock(node: Json): string {
  const code = plainText(node);
  const longest = Math.max(2, ...(code.match(/`{3,}/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  const language = attr(node, "language") ?? "";
  return `${fence}${language}\n${code}\n${fence}`;
}

function block(node: Json, links: MarkdownLinks): string {
  switch (node.type) {
    case "paragraph":
      return inlineContent(node, links);
    case "heading": {
      const level = Math.min(Math.max(Number(node.attrs?.level) || 1, 1), 6);
      return `${"#".repeat(level)} ${inlineContent(node, links)}`.trimEnd();
    }
    case "blockquote":
      return indent(blocks(node.content ?? [], links), "> ").replace(/^$/gm, ">");
    case "callout": {
      const emoji = attr(node, "emoji");
      const body = blocks(node.content ?? [], links);
      return indent(emoji ? `${emoji} ${body}` : body, "> ").replace(/^$/gm, ">");
    }
    case "codeBlock":
      return codeBlock(node);
    case "horizontalRule":
      return "---";
    case "bulletList":
      return (node.content ?? []).map((item) => listItem(item, "- ", links)).join("\n");
    case "orderedList": {
      const start = Number(node.attrs?.start) || 1;
      return (node.content ?? []).map((item, index) => listItem(item, `${start + index}. `, links)).join("\n");
    }
    case "taskList":
      return (node.content ?? []).map((item) => listItem(item, item.attrs?.checked === true ? "- [x] " : "- [ ] ", links)).join("\n");
    case "listItem":
    case "taskItem":
      return listItem(node, "- ", links);
    case "details": {
      const summary = node.content?.find((child) => child.type === "detailsSummary");
      const content = node.content?.find((child) => child.type === "detailsContent");
      const body = content ? blocks(content.content ?? [], links) : "";
      return [`<details>`, `<summary>${escapeHtml(summary ? plainText(summary) : "")}</summary>`, "", body, "", `</details>`].filter((line, index, all) => line || all[index - 1] !== "").join("\n");
    }
    case "table":
      return table(node, links);
    case "image": {
      const id = attr(node, "attachmentId");
      const file = id ? links.file?.(id) : null;
      const href = file?.href ?? attr(node, "src");
      const alt = node.attrs?.decorative === true ? "" : escapeMarkdown(attr(node, "alt") ?? "");
      const caption = attr(node, "caption");
      const image = href ? `![${alt}](${destination(href)})` : `_${UNAVAILABLE.file}_`;
      return caption ? `${image}\n_${escapeMarkdown(caption)}_` : image;
    }
    case "fileBlock": {
      const id = attr(node, "attachmentId");
      const file = id ? links.file?.(id) : null;
      return file ? link(escapeMarkdown(file.title), file.href) : `_${UNAVAILABLE.file}_`;
    }
    case "decisionEmbed": {
      const id = attr(node, "decisionId");
      const decision = id ? links.decision?.(id) : null;
      if (!decision) return `> _${UNAVAILABLE.decision}_`;
      return `> **Decision:** ${link(escapeMarkdown(decision.title), decision.href)}${decision.status ? ` (${escapeMarkdown(decision.status)})` : ""}`;
    }
    case "decisionDraft":
      return `**Decision to record:** ${inlineContent(node, links)}`.trimEnd();
    default:
      return node.content ? blocks(node.content, links) : "";
  }
}

function blocks(nodes: Json[], links: MarkdownLinks, separator = "\n\n"): string {
  return nodes.map((node) => block(node, links)).filter((text) => text !== "").join(separator);
}

// The content of a page as Markdown (no front matter, no title).
export function pageToMarkdown(doc: Json | null | undefined, links: MarkdownLinks = {}): string {
  if (!doc?.content?.length) return "";
  return blocks(doc.content, links);
}

// The whole file: front matter, the title as the one top heading, the body.
export function pageMarkdownFile(meta: PageFrontMatter, doc: Json | null | undefined, links: MarkdownLinks = {}): string {
  const body = pageToMarkdown(doc, links);
  const title = escapeMarkdown(meta.title || "Untitled");
  return `${frontMatter(meta)}\n\n# ${title}\n${body ? `\n${body}\n` : ""}`;
}

// A safe download name from a title: "Launch plan 2027.md".
export function exportFileName(title: string, extension: "md" | "csv"): string {
  const base = title.normalize("NFKC").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80).replace(/[. ]+$/, "");
  return `${base || "Untitled"}.${extension}`;
}
