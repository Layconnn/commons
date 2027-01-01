import type { ImportItemInput } from "@repo/validators/enterprise";
import { databaseSchemaSchema, DATABASE_LIMITS, type DatabaseSchema, type PropertyDef, type PropertyValue } from "@repo/validators/database";
import { PAGE_TITLE_MAX } from "@repo/validators/page";
import * as Y from "yjs";

import { Prisma, type PageAccess, type PageKind } from "../../app/generated/prisma/client";
import { importedPageJson, plainPage } from "../../lib/imports/page-content";
import { shortHash } from "../../lib/imports/paths";
import { checkValue, newProperty, nextOptionColor } from "../../lib/pages/database/values";
import { extractReferences, extractTasks, extractText } from "../../lib/pages/derive";
import { MAX_DEPTH, MAX_PAGES, MAX_ROWS } from "../../lib/pages/limits";
import { positionsBetween } from "../../lib/pages/order";
import { pageFragment, writeJsonToFragment, type PageJson } from "../../lib/pages/schema";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { checkDocument } from "../pages/doc-store";
import { importedId } from "./ids";

// Creating an import's pages, databases and rows (H7 TDD, Imports; FRD FR-50
// to FR-54), a batch at a time in the caller's transaction. The rows written
// are the ones pageService and databaseService write; done in bulk because a
// batch holds up to 50, and without their per-item activity (FR-54). Derived
// fields (text, to-dos) are filled here, so imported pages are searchable at
// once; references wait until every page exists (linkImportedPages).

type Tx = Prisma.TransactionClient;
type PageItem = Extract<ImportItemInput, { type: "page" }>;
type DatabaseItem = Extract<ImportItemInput, { type: "database" }>;
type RowItem = Extract<ImportItemInput, { type: "row" }>;

export type ImportTarget = {
  jobId: string;
  workspaceId: string;
  userId: string;
  label: string;
  // The page everything goes under, or the top of the tree.
  parentId: string | null;
  access: PageAccess;
  contents: ReadonlyMap<string, Converted>;
};

export type Written = { sourceKey: string; kind: "page" | "database" | "row" | "task"; refId: string };

// Control characters and broken surrogates never reach PostgreSQL.
export const cleanText = (text: string) => text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").toWellFormed();
export const cleanTitle = (text: string, max = PAGE_TITLE_MAX) => cleanText(text).replace(/\s+/g, " ").trim().slice(0, max).toWellFormed();

// The tree's lock, shared with the page and database services.
export async function lockTree(tx: Tx, workspaceId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`page-tree:${workspaceId}`}))`;
}

// An item's text as a page document. simplified: kept as plain text.
export type Converted = { content: Content; simplified: boolean };
type Content = { docState: Uint8Array<ArrayBuffer>; contentJson: PageJson; plainText: string; wordCount: number };

function stateOf(json: PageJson): Uint8Array<ArrayBuffer> {
  const doc = new Y.Doc();
  try {
    writeJsonToFragment(pageFragment(doc), json);
    checkDocument(doc);
    return Y.encodeStateAsUpdate(doc) as Uint8Array<ArrayBuffer>;
  } finally {
    doc.destroy();
  }
}

// A page's document and what derivePage would fill in. Text that doesn't fit
// as blocks is kept as written; simplified tells the person which page.
function contentOf(jobId: string, markdown: string): Converted {
  const text = cleanText(markdown);
  const { json, converted } = importedPageJson(text, (key) => importedId(jobId, key));
  const build = (content: PageJson): Content => {
    const derived = extractText(content);
    return { docState: stateOf(content), contentJson: content, plainText: derived.text, wordCount: derived.words };
  };
  try {
    return { content: build(json), simplified: !converted };
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== "BAD_REQUEST") throw error;
    return { content: build(plainPage(text)), simplified: true };
  }
}

// A batch's documents, made before its transaction: a long text takes a
// moment, and the tree must not stay locked for it.
export function convertItems(jobId: string, items: readonly ImportItemInput[]): Map<string, Converted> {
  const contents = new Map<string, Converted>();
  for (const item of items) {
    if (item.type === "page" || (item.type === "row" && item.markdown?.trim())) contents.set(item.sourceKey, contentOf(jobId, item.markdown ?? ""));
  }
  return contents;
}

type Parent = { id: string; kind: PageKind; access: PageAccess; parentId: string | null; depth: number };

async function depthOf(tx: Tx, pageId: string): Promise<number> {
  const [row] = await tx.$queryRaw<{ depth: number }[]>`
    WITH RECURSIVE up AS (
      SELECT "id", "parentId", 1 AS depth FROM "Page" WHERE "id" = ${pageId}
      UNION ALL
      SELECT p."id", p."parentId", up.depth + 1 FROM "Page" p JOIN up ON p."id" = up."parentId" WHERE up.depth < ${MAX_DEPTH * 5}
    )
    SELECT max(depth)::int AS depth FROM up`;
  return row?.depth ?? 1;
}

// Where an item goes: under its own parent when that page is still there,
// else under the import's destination. Past ten levels it stays at the tenth.
async function parentFinder(tx: Tx, target: ImportTarget) {
  const known = new Map<string, Parent | null>();
  const load = async (id: string): Promise<Parent | null> => {
    if (known.has(id)) return known.get(id)!;
    const page = await tx.page.findFirst({
      where: { id, workspaceId: target.workspaceId, archivedAt: null, isTemplate: false, databaseId: null },
      select: { id: true, kind: true, access: true, parentId: true, createdById: true },
    });
    // Someone else's private page is never a place for this import.
    const usable = page && page.kind === "DOC" && (page.access !== "PRIVATE" || page.createdById === target.userId);
    const parent = usable ? { id: page.id, kind: page.kind, access: page.access, parentId: page.parentId, depth: await depthOf(tx, page.id) } : null;
    known.set(id, parent);
    return parent;
  };
  let flattened = 0;
  return {
    async find(parentKey: string | undefined): Promise<{ id: string | null; access: PageAccess; depth: number }> {
      let parent = (parentKey ? await load(importedId(target.jobId, parentKey)) : null) ?? (target.parentId ? await load(target.parentId) : null);
      let moved = false;
      while (parent && parent.depth >= MAX_DEPTH) {
        moved = true;
        parent = parent.parentId ? await load(parent.parentId) : null;
      }
      if (moved) flattened += 1;
      return parent ? { id: parent.id, access: parent.access, depth: parent.depth + 1 } : { id: null, access: target.parentId ? target.access : "WORKSPACE", depth: 1 };
    },
    // Pages of this batch can be parents of later ones in it.
    add(page: Parent) { known.set(page.id, page); },
    flattened: () => flattened,
  };
}

// The next n positions at the end of a section, as pageService orders them.
async function positionsAtEnd(tx: Tx, target: ImportTarget, parentId: string | null, access: PageAccess, n: number): Promise<string[]> {
  const last = await tx.page.findFirst({
    where: {
      workspaceId: target.workspaceId, parentId, databaseId: null,
      ...(parentId ? {} : access === "PRIVATE" ? { access: "PRIVATE", createdById: target.userId } : { access: { not: "PRIVATE" } }),
    },
    orderBy: [{ position: "desc" }, { id: "desc" }],
    select: { position: true },
  });
  return positionsBetween(last?.position ?? null, null, n);
}

const PAGE_LIMIT = `This workspace has ${MAX_PAGES.toLocaleString("en-US")} pages and rows, the most it can hold. Undo this import or delete pages for good from the trash.`;

export async function assertRoom(tx: Tx, workspaceId: string, adding: number, message = PAGE_LIMIT) {
  if (adding && (await tx.page.count({ where: { workspaceId } })) + adding > MAX_PAGES) throw new AppError("BAD_REQUEST", message);
}

function propertyId(key: string) {
  return `p_${shortHash(key)}`.slice(0, 24);
}

// The database's properties from the import's columns; the ids come from the
// column keys, so later batches find them again.
function schemaOf(item: DatabaseItem): DatabaseSchema {
  const taken = new Set<string>();
  const properties: PropertyDef[] = [{ id: "title", name: "Title", type: "title" }];
  for (const column of item.properties) {
    const id = propertyId(column.key);
    if (taken.has(id) || properties.length >= DATABASE_LIMITS.properties) continue;
    taken.add(id);
    const property: PropertyDef = { ...newProperty(cleanTitle(column.name, 60) || "Column", column.type, []), id };
    if (column.type === "select") {
      property.options = [];
      for (const label of column.options ?? []) {
        const clean = cleanTitle(label, DATABASE_LIMITS.optionLabel);
        if (!clean || property.options.some((option) => option.label.toLowerCase() === clean.toLowerCase())) continue;
        property.options.push({ id: `o_${property.options.length + 1}`, label: clean, color: nextOptionColor(property.options) });
      }
    }
    if (column.type === "date" && column.time) property.format = "dateTime";
    properties.push(property);
  }
  return { properties };
}

// A cell as its property stores it, or nothing when it doesn't fit.
function valueOf(property: PropertyDef, cell: string | number | boolean | null): PropertyValue | null {
  const text = typeof cell === "string" ? cleanText(cell).trim() : cell;
  let value: PropertyValue | null = null;
  if (property.type === "text" && text !== null) value = { type: "text", value: String(text).slice(0, DATABASE_LIMITS.text).toWellFormed() };
  else if (property.type === "number" && typeof text === "number" && Number.isFinite(text)) value = { type: "number", value: text };
  else if (property.type === "checkbox" && typeof text === "boolean") value = { type: "checkbox", value: text };
  else if (property.type === "select" && typeof text === "string") {
    const option = property.options?.find((candidate) => candidate.label.toLowerCase() === text.toLowerCase());
    if (option) value = { type: "select", value: option.id };
  } else if (property.type === "date" && typeof text === "string") {
    const match = /^(\d{4}-\d{2}-\d{2})(?: ([01]\d|2[0-3]):([0-5]\d))?$/.exec(text);
    const real = match && !Number.isNaN(Date.parse(`${match[1]}T00:00:00Z`)) && new Date(`${match[1]}T00:00:00Z`).toISOString().startsWith(match[1]!);
    if (match && real) value = { type: "date", value: match[1]!, ...(match[2] ? { time: `${match[2]}:${match[3]}` } : {}) };
  }
  const checked = checkValue(property, value);
  return checked.ok ? checked.value : null;
}

// To-dos in the new pages, as derivePage keeps them (knowledge FR-67).
async function keepTasks(tx: Tx, target: ImportTarget, pages: { id: string; content: Content }[]) {
  const now = new Date();
  const data = pages.flatMap(({ id, content }) => extractTasks(content.contentJson).map((task) => ({
    workspaceId: target.workspaceId, pageId: id, blockId: task.blockId, text: task.text, checked: task.checked, checkedAt: task.checked ? now : null,
  })));
  if (data.length) await tx.pageTask.createMany({ data, skipDuplicates: true });
}

const contentData = (content: Content) => ({ docState: content.docState, contentJson: content.contentJson as Prisma.InputJsonValue, plainText: content.plainText, wordCount: content.wordCount, derivedAt: new Date() });

// Pages and databases of one batch. The caller holds the tree's lock.
export async function writePages(tx: Tx, target: ImportTarget, items: (PageItem | DatabaseItem)[]): Promise<{ written: Written[]; warnings: string[] }> {
  if (!items.length) return { written: [], warnings: [] };
  await assertRoom(tx, target.workspaceId, items.length);
  const finder = await parentFinder(tx, target);
  const warnings: string[] = [];
  const placed: { item: PageItem | DatabaseItem; id: string; title: string; parentId: string | null; access: PageAccess; content: Content | null }[] = [];
  for (const item of items) {
    const id = importedId(target.jobId, item.sourceKey);
    const parent = await finder.find(item.parentKey);
    const title = cleanTitle(item.title);
    let content: Content | null = null;
    if (item.type === "page") {
      const built = target.contents.get(item.sourceKey);
      content = built?.content ?? null;
      if (built?.simplified) warnings.push(`“${title || "Untitled"}” is kept as plain text because its formatting can’t be converted.`);
      finder.add({ id, kind: "DOC", access: parent.access, parentId: parent.id, depth: parent.depth });
    }
    placed.push({ item, id, title, parentId: parent.id, access: parent.access, content });
  }
  // Positions per section, in the order the items came.
  const sections = new Map<string, typeof placed>();
  for (const entry of placed) {
    const key = `${entry.parentId ?? ""}|${entry.parentId ? "" : entry.access}`;
    sections.set(key, [...(sections.get(key) ?? []), entry]);
  }
  const positions = new Map<string, string>();
  for (const section of sections.values()) {
    const keys = await positionsAtEnd(tx, target, section[0]!.parentId, section[0]!.access, section.length);
    section.forEach((entry, index) => positions.set(entry.id, keys[index]!));
  }
  await tx.page.createMany({
    data: placed.map(({ item, id, title, parentId, access, content }) => ({
      id, workspaceId: target.workspaceId, kind: item.type === "database" ? "DATABASE" as const : "DOC" as const, parentId, position: positions.get(id)!, title, access,
      createdById: target.userId, createdByLabel: target.label, ownerId: target.userId, importJobId: target.jobId,
      ...(content ? contentData(content) : {}),
      ...(item.type === "database" ? { dbSchema: schemaOf(item) as unknown as Prisma.InputJsonValue } : {}),
    })),
  });
  const databases = placed.filter((entry) => entry.item.type === "database");
  if (databases.length) {
    await tx.databaseView.createMany({
      data: databases.map(({ id }) => ({ workspaceId: target.workspaceId, databaseId: id, name: "Table", type: "TABLE" as const, position: positionsBetween(null, null, 1)[0]!, createdById: target.userId })),
    });
  }
  await keepTasks(tx, target, placed.flatMap(({ id, content }) => (content ? [{ id, content }] : [])));
  if (finder.flattened()) warnings.push(`Some pages were more than ${MAX_DEPTH} levels deep and were moved up to level ${MAX_DEPTH}.`);
  return { written: placed.map(({ item, id }) => ({ sourceKey: item.sourceKey, kind: item.type, refId: id })), warnings };
}

const DATABASE_GONE = "The database these rows belong to is no longer here. Cancel this import and start again.";

export async function writeRows(tx: Tx, target: ImportTarget, items: RowItem[]): Promise<{ written: Written[]; warnings: string[]; databaseIds: string[] }> {
  const warnings: string[] = [];
  const written: Written[] = [];
  const databaseIds: string[] = [];
  if (!items.length) return { written, warnings, databaseIds };
  await assertRoom(tx, target.workspaceId, items.length);
  const byDatabase = new Map<string, RowItem[]>();
  for (const item of items) byDatabase.set(item.databaseKey, [...(byDatabase.get(item.databaseKey) ?? []), item]);
  for (const [databaseKey, rows] of byDatabase) {
    const databaseId = importedId(target.jobId, databaseKey);
    // Schema changes and new rows in a database happen one at a time.
    const [database] = await tx.$queryRaw<{ dbSchema: Prisma.JsonValue; archivedAt: Date | null }[]>`
      SELECT "dbSchema", "archivedAt" FROM "Page" WHERE "id" = ${databaseId} AND "importJobId" = ${target.jobId} AND "kind" = 'DATABASE' FOR UPDATE`;
    const schema = databaseSchemaSchema.safeParse(database?.dbSchema);
    if (!database || database.archivedAt || !schema.success) throw new AppError("CONFLICT", DATABASE_GONE);
    if (await tx.page.count({ where: { databaseId, archivedAt: null } }) + rows.length > MAX_ROWS) throw new AppError("BAD_REQUEST", `A database holds up to ${MAX_ROWS.toLocaleString("en-US")} rows.`);
    const byId = new Map(schema.data.properties.map((property) => [property.id, property]));
    const last = await tx.page.findFirst({ where: { databaseId, archivedAt: null }, orderBy: [{ position: "desc" }, { id: "desc" }], select: { position: true } });
    const positions = positionsBetween(last?.position ?? null, null, rows.length);
    const contents: { id: string; content: Content }[] = [];
    const data = rows.map((row, index) => {
      const id = importedId(target.jobId, row.sourceKey);
      const title = cleanTitle(row.title);
      const properties: Record<string, PropertyValue> = {};
      for (const [key, cell] of Object.entries(row.cells)) {
        const property = byId.get(propertyId(key));
        const value = property ? valueOf(property, cell) : null;
        if (property && value) properties[property.id] = value;
      }
      const built = target.contents.get(row.sourceKey);
      const content = built?.content ?? null;
      if (built) {
        contents.push({ id, content: built.content });
        if (built.simplified) warnings.push(`“${title || "Untitled"}” is kept as plain text because its formatting can’t be converted.`);
      }
      written.push({ sourceKey: row.sourceKey, kind: "row", refId: id });
      return {
        id, workspaceId: target.workspaceId, databaseId, position: positions[index]!, title,
        // Access comes from the database (page.access.ts); the row's own stays Workspace.
        access: "WORKSPACE" as const, createdById: target.userId, createdByLabel: target.label, ownerId: target.userId, importJobId: target.jobId,
        properties: properties as unknown as Prisma.InputJsonValue, ...(content ? contentData(content) : {}),
      };
    });
    await tx.page.createMany({ data });
    await keepTasks(tx, target, contents);
    databaseIds.push(databaseId);
  }
  return { written, warnings, databaseIds };
}

const LINK_BATCH = 100;

// Backlinks between the import's pages (knowledge FR-33), once all of them
// exist. Safe to repeat; derivePage keeps them in step after that.
export async function linkImportedPages(jobId: string): Promise<void> {
  let cursor = "";
  for (;;) {
    const pages = await prisma.$queryRaw<{ id: string; workspaceId: string; contentJson: PageJson }[]>`
      SELECT "id", "workspaceId", "contentJson" FROM "Page"
      WHERE "importJobId" = ${jobId} AND "id" > ${cursor} AND "contentJson"::text LIKE '%"pageLink"%'
      ORDER BY "id" ASC LIMIT ${LINK_BATCH}`;
    if (!pages.length) return;
    const references = pages.flatMap((page) => extractReferences(page.contentJson).filter((ref) => ref.kind === "PAGE_LINK").map((ref) => ({ ...ref, workspaceId: page.workspaceId, pageId: page.id })));
    const targets = [...new Set(references.map((ref) => ref.targetPageId!))];
    const existing = new Set((await prisma.page.findMany({ where: { id: { in: targets } }, select: { id: true, workspaceId: true } })).filter((page) => page.workspaceId === pages[0]!.workspaceId).map((page) => page.id));
    const data = references.filter((ref) => existing.has(ref.targetPageId!));
    if (data.length) await prisma.pageReference.createMany({ data, skipDuplicates: true });
    if (pages.length < LINK_BATCH) return;
    cursor = pages.at(-1)!.id;
  }
}
