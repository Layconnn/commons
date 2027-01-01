import { IMPORT_MAX_PAGES, IMPORT_MAX_ROWS, IMPORT_PAGE_MAX_BYTES } from "../enterprise/limits";
import { chooseColumns, columnCells, DATABASE_COLUMNS_MAX, parseCsv } from "./csv";
import { cutTitle, rewriteLinks, splitLong, titleAndBody, type LinkTarget } from "./markdown-text";
import { byName, directoryOf, extensionOf, fileNameOf, isCsv, isMarkdown, keyOf, normalizePath, notionIdOf, plural, stripNotionId, withoutExtension } from "./paths";
import { ImportProblem, type ImportDatabase, type ImportDatabaseRow, type ImportPage, type ParsedImport, type Upload, type UploadFile } from "./types";

// Markdown folders and Notion exports into pages and databases (H7 FRD,
// FR-50, FR-52). Folders become parent pages; in both, a folder beside a file
// of the same name belongs to that file ("Plan.md" and "Plan/"). In a Notion
// export a CSV is a database, and the pages in its folder are its rows.

// A database holds this many rows (knowledge FR-46); longer ones are split.
const ROWS_PER_DATABASE = 1_000;

type Node = { key: string; path: string; title: string; body: string };

const baseName = (path: string) => withoutExtension(fileNameOf(path));
// Letters and digits only: Notion shortens and cleans file names.
const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

// Folders that only wrap a Notion export ("Export-1f2e…", "Private & Shared").
function unwrap(files: UploadFile[], others: string[]): { files: UploadFile[]; others: string[] } {
  let current = { files, others };
  for (;;) {
    const top = new Set(current.files.map((file) => file.path.split("/")[0]!));
    const [only] = top;
    if (top.size !== 1 || !current.files.every((file) => file.path.includes("/"))) return current;
    const cut = (path: string) => (path.startsWith(`${only}/`) ? path.slice(only!.length + 1) : path);
    current = { files: current.files.map((file) => ({ ...file, path: cut(file.path) })), others: current.others.map(cut) };
  }
}

// "Name: value" lines Notion writes under a row page's title, by column name.
function rowProperties(body: string, columns: readonly string[]): { values: Map<string, string>; body: string } {
  const known = new Map(columns.map((name) => [name.toLowerCase(), name]));
  const values = new Map<string, string>();
  const lines = body.split("\n");
  let at = 0;
  while (at < lines.length) {
    const match = /^([^:\n]{1,100}):[ \t]?(.*)$/.exec(lines[at]!);
    const name = match ? known.get(match[1]!.trim().toLowerCase()) : undefined;
    if (!match || !name || values.has(name)) break;
    values.set(name, match[2]!.trim());
    at += 1;
  }
  return { values, body: lines.slice(at).join("\n").trim() };
}

export function parseFiles(upload: Upload, kind: "MARKDOWN" | "NOTION"): ParsedImport {
  const notion = kind === "NOTION";
  const { files: all, others } = notion ? unwrap(upload.files, upload.others) : upload;
  const warnings: string[] = [];
  const clean = notion ? stripNotionId : (name: string) => name;

  // Notion writes a database twice: as its view shows it, and "…_all.csv" whole.
  const paths = new Set(all.map((file) => file.path));
  const wholeOf = (path: string) => path.replace(/\.csv$/i, "_all.csv");
  const csvAlias = new Map<string, string>();
  const csvs: UploadFile[] = [];
  const markdown: UploadFile[] = [];
  let strayCsv = 0;
  for (const file of all) {
    if (isCsv(file.path)) {
      if (!notion) strayCsv += 1;
      else if (!/_all\.csv$/i.test(file.path) && paths.has(wholeOf(file.path))) csvAlias.set(file.path, wholeOf(file.path));
      else csvs.push(file);
    } else if (isMarkdown(file.path)) {
      if (new TextEncoder().encode(file.text).byteLength > IMPORT_PAGE_MAX_BYTES) warnings.push(`“${fileNameOf(file.path)}” is over 1 MB, the most one page can have, so it is left out.`);
      else markdown.push(file);
    }
  }
  if (!markdown.length && !csvs.length) {
    throw new ImportProblem(notion ? "No pages found in this zip. In Notion, export as “Markdown & CSV”." : "No Markdown files found. Choose .md files, or a zip of them.");
  }
  if (strayCsv) warnings.push(`${plural(strayCsv, "CSV file")} left out. Import each as CSV to make a database or tasks.`);

  const nodes: Node[] = markdown.map((file) => ({ key: keyOf(file.path), path: file.path, ...titleAndBody(file.text, file.path, clean) }));

  // ---- Who owns each folder ----
  const nameOfCsv = (path: string) => baseName(path).replace(/_all$/i, "");
  const beside = new Map<string, { exact: Map<string, string>; loose: Map<string, string[]> }>();
  for (const path of [...markdown.map((file) => file.path), ...csvs.map((file) => file.path)]) {
    const directory = directoryOf(path);
    const entry = beside.get(directory) ?? { exact: new Map(), loose: new Map() };
    const name = isCsv(path) ? nameOfCsv(path) : baseName(path);
    if (!entry.exact.has(name)) entry.exact.set(name, path);
    const loose = clean(name);
    entry.loose.set(loose, [...(entry.loose.get(loose) ?? []), path]);
    beside.set(directory, entry);
  }
  // The file a folder belongs to: the same name, or in Notion the one file
  // whose name matches without its id.
  const ownerOf = (directory: string): string | null => {
    const siblings = beside.get(directoryOf(directory));
    const name = fileNameOf(directory);
    const exact = siblings?.exact.get(name);
    if (exact) return exact;
    const loose = notion ? siblings?.loose.get(clean(name)) ?? [] : [];
    return loose.length === 1 ? loose[0]! : null;
  };

  const folderPages = new Map<string, { title: string; directory: string }>();
  const folderKey = (directory: string) => keyOf(`${directory}/`);
  const contentPaths = [...markdown, ...csvs].map((file) => file.path);
  for (const path of contentPaths) {
    for (let directory = directoryOf(path); directory; directory = directoryOf(directory)) {
      if (!folderPages.has(directory) && !ownerOf(directory)) folderPages.set(directory, { title: cutTitle(clean(fileNameOf(directory)) || "Untitled"), directory });
    }
  }

  const databasePaths = new Set(csvs.map((file) => file.path));
  const isRow = (path: string) => {
    const owner = directoryOf(path) ? ownerOf(directoryOf(path)) : null;
    return owner !== null && databasePaths.has(owner);
  };
  // Rows and databases can't hold pages (knowledge TDD): what is inside one
  // goes where its database is.
  const moved = new Set<string>();
  const parentOf = (path: string): string | undefined => {
    const origin = path;
    let directory = directoryOf(path);
    while (directory) {
      const owner = ownerOf(directory);
      if (!owner) return folderKey(directory);
      if (!databasePaths.has(owner) && !isRow(owner)) return keyOf(owner);
      moved.add(origin);
      // Past the row to its database, and past the database to where it is.
      directory = directoryOf(databasePaths.has(owner) ? owner : ownerOf(directoryOf(owner))!);
    }
    return undefined;
  };

  // ---- Links ----
  const keys = new Map<string, string>();
  for (const path of contentPaths) keys.set(path, keyOf(path));
  for (const [view, whole] of csvAlias) keys.set(view, keyOf(whole));
  const byId = new Map<string, string>();
  if (notion) for (const path of contentPaths) {
    const id = notionIdOf(isCsv(path) ? nameOfCsv(path) : baseName(path));
    if (id) byId.set(id, keyOf(path));
  }
  const lower = new Map([...keys].map(([path, key]) => [path.toLowerCase(), key]));
  const left = new Set(others);
  const totals = { images: 0, files: 0, missing: 0 };
  const withLinks = (path: string, body: string): string => {
    const directory = directoryOf(path);
    const resolve = (href: string): LinkTarget => {
      const found = normalizePath(`${directory}/${href}`);
      const key = keys.get(found) ?? lower.get(found.toLowerCase()) ?? keys.get(`${found}.md`);
      if (key) return { kind: "item", key };
      if (folderPages.has(found)) return { kind: "item", key: folderKey(found) };
      const extension = extensionOf(found);
      if (left.has(found) || (notion && extension && !isMarkdown(found) && !isCsv(found))) return { kind: "file", name: fileNameOf(found) };
      return { kind: "missing" };
    };
    const web = (href: string) => {
      if (!notion || !/^https?:\/\/([\w-]+\.)*notion\.(so|site|com)\//i.test(href)) return null;
      return byId.get(notionIdOf(href.split(/[?#]/)[0]!) ?? "") ?? null;
    };
    const result = rewriteLinks(body, resolve, { web });
    totals.images += result.images;
    totals.files += result.files;
    totals.missing += result.missing;
    // Notion writes a callout as an <aside>.
    return notion ? result.markdown.replace(/^<aside>\n([\s\S]*?)\n?^<\/aside>[ \t]*$/gm, (_, inner: string) => inner.trim().split("\n").map((line) => `> ${line}`.trimEnd()).join("\n")) : result.markdown;
  };

  // ---- Pages ----
  const pages: ImportPage[] = [];
  let split = 0;
  for (const { title, directory } of folderPages.values()) pages.push({ key: folderKey(directory), ...parentField(parentOf(directory)), title, markdown: "" });
  const rowNodes = new Map<string, Node[]>();
  for (const node of nodes) {
    if (isRow(node.path)) {
      const owner = ownerOf(directoryOf(node.path))!;
      rowNodes.set(owner, [...(rowNodes.get(owner) ?? []), node]);
      continue;
    }
    const parts = splitLong(withLinks(node.path, node.body));
    if (parts.length > 1) split += 1;
    parts.forEach((part, index) => pages.push({
      key: index ? `${node.key}#${index + 1}` : node.key,
      ...parentField(parentOf(node.path)),
      title: index ? cutTitle(`${node.title} (part ${index + 1})`) : node.title,
      markdown: part,
    }));
  }

  // ---- Databases ----
  const databases: ImportDatabase[] = [];
  for (const file of csvs) {
    const title = cutTitle(clean(nameOfCsv(file.path)) || "Untitled");
    let table;
    try {
      table = parseCsv(file.text, { maxColumns: Number.MAX_SAFE_INTEGER });
    } catch (error) {
      if (!(error instanceof ImportProblem)) throw error;
      // An empty database still has its pages.
      table = { columns: [{ name: "Name", values: [] }], rowCount: 0 };
    }
    const [titles, ...columns] = table.columns;
    const choices = chooseColumns(table).slice(1);
    const dropped = choices.filter((choice) => !choice.include).length;
    if (dropped) warnings.push(`“${title}” has ${plural(columns.length, "property", "properties")}; the first ${DATABASE_COLUMNS_MAX} are imported.`);

    const names = columns.map((column) => column.name);
    const waiting = new Map<string, { node: Node; values: Map<string, string>; body: string }[]>();
    for (const node of rowNodes.get(file.path) ?? []) {
      const entry = { node, ...rowProperties(node.body, names) };
      waiting.set(plain(node.title), [...(waiting.get(plain(node.title)) ?? []), entry]);
    }
    const rows: ImportDatabaseRow[] = [];
    for (let index = 0; index < table.rowCount; index += 1) {
      const rowTitle = titles!.values[index]!;
      const values = columns.map((column) => column.values[index]!);
      const candidates = waiting.get(plain(rowTitle)) ?? [];
      // Several pages with one title: the one whose properties agree most.
      const score = (entry: { values: Map<string, string> }) => names.filter((name, at) => (entry.values.get(name) ?? "") === values[at]).length;
      const best = candidates.reduce<(typeof candidates)[number] | null>((found, entry) => (!found || score(entry) > score(found) ? entry : found), null);
      if (best) candidates.splice(candidates.indexOf(best), 1);
      rows.push({ key: best ? best.node.key : `${keyOf(file.path)}:${index + 1}`, title: cutTitle(rowTitle.replace(/\s+/g, " ")), values, ...rowBody(best) });
    }
    // Pages in its folder that the CSV doesn't list are rows too.
    for (const entry of [...waiting.values()].flat()) {
      rows.push({ key: entry.node.key, title: entry.node.title, values: names.map((name) => entry.values.get(name) ?? ""), ...rowBody(entry) });
    }

    const key = keyOf(file.path);
    const parts = Math.max(1, Math.ceil(rows.length / ROWS_PER_DATABASE));
    if (parts > 1) warnings.push(`“${title}” has ${plural(rows.length, "row")}. A database holds up to 1,000, so it becomes ${parts} databases.`);
    for (let part = 0; part < parts; part += 1) {
      databases.push({
        key: part ? `${key}#${part + 1}` : key,
        ...parentField(parentOf(file.path)),
        title: parts > 1 ? cutTitle(`${title} (${part + 1} of ${parts})`) : title,
        columns: choices,
        rows: rows.slice(part * ROWS_PER_DATABASE, (part + 1) * ROWS_PER_DATABASE),
      });
    }
    const lost = choices.reduce((sum, choice, at) => sum + (choice.include ? columnCells(columns[at]!.values, choice.type).lost : 0), 0);
    if (lost) warnings.push(`${plural(lost, "value")} in “${title}” ${lost === 1 ? "doesn’t" : "don’t"} fit its property and will be shortened or left empty.`);
  }

  function rowBody(entry: { node: Node; body: string } | null): { markdown?: string } {
    if (!entry?.body) return {};
    const [first, ...rest] = splitLong(withLinks(entry.node.path, entry.body));
    if (rest.length) {
      split += 1;
      rest.forEach((part, index) => pages.push({ key: `${entry.node.key}#${index + 2}`, ...parentField(parentOf(ownerOf(directoryOf(entry.node.path))!)), title: cutTitle(`${entry.node.title} (part ${index + 2})`), markdown: part }));
    }
    return first ? { markdown: first } : {};
  }

  const limits: [number, number, string][] = [[pages.length, IMPORT_MAX_PAGES, "pages"], [databases.reduce((sum, database) => sum + database.rows.length, 0), IMPORT_MAX_ROWS, "database rows"]];
  for (const [found, most, what] of limits) {
    if (found > most) throw new ImportProblem(`This upload has ${found.toLocaleString("en-US")} ${what}. An import takes up to ${most.toLocaleString("en-US")}.`);
  }
  if (totals.images) warnings.push(`${plural(totals.images, "image")} won’t be imported. Each is named where it was.`);
  if (totals.files) warnings.push(`${plural(totals.files, "attachment")} won’t be imported. Each is named where it was.`);
  if (totals.missing) warnings.push(`${plural(totals.missing, "link")} ${totals.missing === 1 ? "points" : "point"} outside ${notion ? "the export" : "these files"} and will be plain text.`);
  if (split) warnings.push(`${plural(split, "page")} ${split === 1 ? "is" : "are"} longer than a page can be and will be split into parts.`);
  if (moved.size) warnings.push(`${plural(moved.size, "page")} inside database rows will sit beside the database, because rows can’t hold pages.`);
  return { pages: parentsFirst(pages), databases, warnings };
}

const parentField = (parentKey: string | undefined) => (parentKey ? { parentKey } : {});

// Level by level, and by name within a parent.
function parentsFirst(pages: ImportPage[]): ImportPage[] {
  const children = new Map<string, ImportPage[]>();
  const keys = new Set(pages.map((page) => page.key));
  for (const page of pages) {
    const parent = page.parentKey && keys.has(page.parentKey) ? page.parentKey : "";
    children.set(parent, [...(children.get(parent) ?? []), page]);
  }
  const ordered: ImportPage[] = [];
  let level = children.get("") ?? [];
  while (level.length) {
    ordered.push(...level);
    level = level.flatMap((page) => children.get(page.key) ?? []);
  }
  for (const list of children.values()) list.sort((a, b) => byName(a.title, b.title) || byName(a.key, b.key));
  return ordered;
}
