// Paths inside an upload (H7 TDD, Imports). A file's normalized path is its
// key: links, parents and repeated batches all name items by it.

export function normalizePath(path: string): string {
  const parts: string[] = [];
  for (const part of path.replace(/\\/g, "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}

export const directoryOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
export const fileNameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const extensionOf = (path: string) => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
export const withoutExtension = (path: string) => path.replace(/\.[^./]+$/, "");

export const isMarkdown = (path: string) => ["md", "markdown"].includes(extensionOf(path));
export const isCsv = (path: string) => extensionOf(path) === "csv";

// Notion ends every exported name with the item's 32 digit id.
const NOTION_ID = /[ _-]?([0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
export const stripNotionId = (name: string) => name.replace(NOTION_ID, "").trim();
export const notionIdOf = (name: string): string | null => NOTION_ID.exec(name)?.[1]?.replace(/-/g, "").toLowerCase() ?? null;

// A short stable hash (cyrb53) for keys too long to store.
export function shortHash(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const KEY_MAX = 200;
export const keyOf = (path: string) => (path.length <= KEY_MAX ? path : `${path.slice(0, KEY_MAX - 14)}~${shortHash(path)}`);

// Names in the order people expect: "2. Plan" before "10. Launch". A fixed
// locale, so the same file always gives the same batches (resume).
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
export const byName = (a: string, b: string) => collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);

export const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
