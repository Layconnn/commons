import { isAllowedLink } from "../pages/schema/extensions";
import { withoutExtension, fileNameOf } from "./paths";

// Reading a Markdown file before it becomes a page (H7 FRD, FR-50, FR-52):
// its title, its links and images, and its size. Code is never touched.

export const TITLE_MAX = 200;
// A page holds 200,000 characters (knowledge FR-21); longer files are split a
// little below that.
export const PAGE_TEXT_MAX = 190_000;

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;

// For each line, whether it is part of a fenced code block (fences included).
export function codeLines(lines: readonly string[]): boolean[] {
  let fence: string | null = null;
  return lines.map((line) => {
    const mark = FENCE.exec(line)?.[1];
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && !line.trim().slice(mark.length).trim()) fence = null;
      return true;
    }
    if (mark) fence = mark;
    return Boolean(mark);
  });
}

// Runs over lines outside fenced code; `change` may replace each one.
export function mapLines(source: string, change: (line: string) => string): string {
  const lines = source.split("\n");
  const code = codeLines(lines);
  return lines.map((line, index) => (code[index] ? line : change(line))).join("\n");
}

// Private-use characters stand in for code spans, so a link whose words hold
// code still reads as one link.
const CODE_SPAN = /(`+)(?!`)([^\n]*?[^`\n])\1(?!`)/g;
export function outsideCode(source: string, change: (text: string) => string): string {
  return mapLines(source, (line) => {
    const spans: string[] = [];
    const held = line.replace(CODE_SPAN, (span) => `\uF0F0${spans.push(span) - 1}\uF0F1`);
    return change(held).replace(/\uF0F0(\d+)\uF0F1/g, (_, index: string) => spans[Number(index)] ?? "");
  });
}

export function splitFrontMatter(source: string): { title: string | null; body: string } {
  const text = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const match = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
  // "---" at the top can also be a divider: front matter has "name: value" lines.
  if (!match || !/^[\w-]+[ \t]*:/m.test(match[1]!)) return { title: null, body: text };
  const raw = /^title[ \t]*:[ \t]*(.+)$/im.exec(match[1]!)?.[1]?.trim() ?? null;
  return { title: raw ? yamlText(raw) : null, body: text.slice(match[0].length) };
}

function yamlText(raw: string): string | null {
  if (raw.startsWith("\"")) {
    try {
      return String(JSON.parse(raw)).trim() || null;
    } catch {
      return raw.replace(/^"|"$/g, "").trim() || null;
    }
  }
  if (raw.startsWith("'") && raw.endsWith("'")) return raw.slice(1, -1).replace(/''/g, "'").trim() || null;
  return raw.replace(/\s+#.*$/, "").trim() || null;
}

// A heading's words, without Markdown's marks.
export function plainHeading(text: string): string {
  return text
    .replace(/\s+#+\s*$/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|~~|==|`)/g, "")
    .replace(/(^|\s)[*_](\S[^*_]*)[*_](?=\s|$)/g, "$1$2")
    .replace(/\\([\\`*_[\]<>~|#+\-.!(){}])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export const cutTitle = (title: string) => (title.length > TITLE_MAX ? `${title.slice(0, TITLE_MAX - 1).trimEnd()}…` : title);

// The page's title (FR-50): front matter, else the first level-1 heading,
// else the file's name. The heading leaves the text when it repeats the title.
export function titleAndBody(source: string, path: string, nameOf: (name: string) => string = (name) => name): { title: string; body: string } {
  const { title: front, body: text } = splitFrontMatter(source);
  // "Title" over "=====" is the other way to write a level-1 heading.
  const body = text.replace(/^([^\s#>*+\-|`~][^\n]*)\n=+[ \t]*(?=\n|$)/, "# $1");
  let heading: string | null = null;
  let headingLine = "";
  mapLines(body, (line) => {
    const match = heading === null ? /^#[ \t]+(.+)$/.exec(line) : null;
    if (match) {
      heading = plainHeading(match[1]!);
      headingLine = line;
    }
    return line;
  });
  const title = front ?? (heading || nameOf(withoutExtension(fileNameOf(path))));
  const start = body.trimStart();
  const repeats = heading !== null && start.startsWith(headingLine) && (!front || front === heading);
  return { title: cutTitle(title), body: (repeats ? start.slice(headingLine.length) : body).replace(/^\n+/, "").trimEnd() };
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

// A link to another imported item, until the server knows its page:
// "#import:<key>".
export const ITEM_LINK = "#import:";
export const itemLink = (key: string) => `${ITEM_LINK}${encodeURIComponent(key).replace(/[-_.!~*'()]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)}`;
export function itemKeyOf(href: string): string | null {
  if (!href.startsWith(ITEM_LINK)) return null;
  try {
    return decodeURIComponent(href.slice(ITEM_LINK.length)) || null;
  } catch {
    return null;
  }
}

export type LinkTarget =
  | { kind: "item"; key: string }
  // A file that was in the upload but isn't imported.
  | { kind: "file"; name: string }
  // Nothing the import knows.
  | { kind: "missing" };

const DESTINATION = String.raw`\(\s*(<[^>\n]*>|(?:[^()\s]|\([^()\s]*\))+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)`;
const IMAGE = new RegExp(String.raw`!\[([^\]\n]*)\]${DESTINATION}`, "g");
const LINK = new RegExp(String.raw`(!?)\[((?:[^[\]\n]|\[[^[\]\n]*\])*)\]${DESTINATION}`, "g");
const AUTOLINK = /<((?:https?:\/\/|mailto:)[^>\s]+)>/gi;
const DEFINITION = /^\s{0,3}\[([^\]\n]+)\]:\s*(<[^>\n]*>|\S+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?\s*$/;

const isWeb = (href: string) => /^(https?:\/\/|mailto:)/i.test(href);
const encodeDestination = (href: string) => href.replace(/[()\s]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
const unbracket = (text: string) => text.replace(/[[\]]/g, "").trim();
const decoded = (href: string) => {
  try {
    return decodeURIComponent(href);
  } catch {
    return href;
  }
};
const lastName = (href: string) => decoded(href.split(/[?#]/)[0]!).split("/").filter(Boolean).at(-1) ?? "image";

export type RewriteResult = { markdown: string; images: number; files: number; missing: number };

// Links between imported files become item links; images and attachments are
// named in place ("Image not imported: map.png"); other relative links keep
// their words (FR-50, FR-52). resolve gets the decoded relative path.
export function rewriteLinks(source: string, resolve: (href: string) => LinkTarget, options: { web?: (href: string) => string | null } = {}): RewriteResult {
  const counts = { images: 0, files: 0, missing: 0 };
  // "[text][name]" with "[name]: address" further down.
  const definitions = new Map<string, string>();
  const body = mapLines(source, (line) => {
    const match = DEFINITION.exec(line);
    if (!match || match[1]!.startsWith("^")) return line;
    definitions.set(match[1]!.toLowerCase(), match[2]!);
    return "";
  });

  const target = (raw: string) => (raw.startsWith("<") ? raw.slice(1, -1) : raw).trim();
  const link = (words: string, raw: string): string => {
    const href = target(raw);
    const text = unbracket(words);
    if (isWeb(href)) {
      const key = options.web?.(href) ?? null;
      if (key) return `[${text || "page"}](${itemLink(key)})`;
      return isAllowedLink(href) ? `[${text || unbracket(href)}](${encodeDestination(href)})` : text;
    }
    // A link to a heading of the same page has nowhere to go in Commons.
    if (href.startsWith("#")) return text;
    // Another scheme ("file:", "javascript:"), or a path from a site's root.
    if (/^[a-z][a-z\d+.-]*:/i.test(href) || href.startsWith("/")) {
      counts.missing += 1;
      return text;
    }
    const found = resolve(decoded(href.split(/[?#]/)[0]!));
    if (found.kind === "item") return `[${text || "page"}](${itemLink(found.key)})`;
    if (found.kind === "file") {
      counts.files += 1;
      return `File not imported: ${found.name}`;
    }
    counts.missing += 1;
    return text;
  };

  const markdown = outsideCode(body, (line) => {
    let next = line;
    if (definitions.size) {
      next = next.replace(/(!?)\[([^[\]\n]+)\]\[([^[\]\n]*)\]/g, (whole, bang: string, words: string, name: string) => {
        const href = definitions.get((name || words).toLowerCase());
        return href ? `${bang}[${words}](${href})` : whole;
      });
    }
    next = next.replace(IMAGE, (_, alt: string, raw: string) => {
      const href = target(raw);
      // A picture on the web keeps its address as a link; its bytes stay there.
      if (/^https?:\/\//i.test(href)) return `[${unbracket(alt) || lastName(href)}](${encodeDestination(href)})`;
      counts.images += 1;
      return `Image not imported: ${/^data:/i.test(href) ? unbracket(alt) || "image" : lastName(href)}`;
    });
    next = next.replace(LINK, (_, bang: string, words: string, raw: string) => `${bang}${link(words, raw)}`);
    return next.replace(AUTOLINK, (_, href: string) => `[${unbracket(href)}](${encodeDestination(href)})`);
  });
  return { markdown: markdown.trim(), ...counts };
}

// A text in parts that each fit a page, cut at blank lines outside code.
export function splitLong(markdown: string, max = PAGE_TEXT_MAX): string[] {
  if (markdown.length <= max) return [markdown];
  const parts: string[] = [];
  let part = "";
  const push = () => { if (part.trim()) parts.push(part.trim()); part = ""; };
  let block = "";
  const endBlock = () => {
    if (!block) return;
    if (part.length + block.length > max) push();
    // One block longer than a page is cut where it must be.
    while (block.length > max) {
      const line = block.lastIndexOf("\n", max);
      const cut = line > 0 ? line : max;
      parts.push(block.slice(0, cut).trim());
      block = block.slice(cut);
    }
    part += block;
    block = "";
  };
  const lines = markdown.split("\n");
  const code = codeLines(lines);
  lines.forEach((line, index) => {
    block += `${line}\n`;
    if (!line.trim() && !code[index]) endBlock();
  });
  endBlock();
  push();
  return parts;
}
