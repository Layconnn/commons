import {
  DATABASE_LIMITS,
  databaseSchemaSchema,
  type DatabaseCell,
  type DatabaseFilter,
  type DatabaseInfo,
  type DatabaseRow,
  type DatabaseRowsInput,
  type DatabaseRowsResult,
  type DatabaseSchema,
  type DatabaseSort,
  type DatabaseViewDef,
  type PropertyDef,
  type PropertyValue,
  type SetDatabaseCellInput,
  type UpdateDatabaseSchemaInput,
} from "@repo/validators/database";
import type { z } from "zod";
import type {
  addDatabaseRowInputSchema,
  createDatabaseInputSchema,
  createDatabaseViewInputSchema,
  databaseRowInputSchema,
  moveDatabaseRowInputSchema,
  reorderDatabaseViewsInputSchema,
  updateDatabaseViewInputSchema,
} from "@repo/validators/database";

import { Prisma, type PageAccess } from "../../app/generated/prisma/client";
import { ERROR_COPY } from "../../lib/pages/labels";
import { MAX_DEPTH, MAX_PAGES, MAX_PROPERTIES, MAX_ROWS, MAX_VIEWS } from "../../lib/pages/limits";
import { comparePositions, positionBetween, positionsBetween } from "../../lib/pages/order";
import {
  GROUPABLE_TYPES,
  checkValue,
  filterApplies,
  hasOptions,
  isReadOnlyType,
  newProperty,
  planRetype,
  retypeNotice,
} from "../../lib/pages/database/values";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { requirePage, type AccessiblePage } from "../pages/page.access";
import { emitPage, type PageAudience } from "../pages/page-live";
import { activityActorLabel, memberLabel, recordActivity } from "./activity.service";
import { checkQuery, filterRows, sortRows, type QueryRow } from "./database.query";
import { getMembershipRole } from "./workspace.access";
import { requireCapability } from "../enterprise/capabilities";

// Databases (knowledge FRD, F11, FR-44 to FR-51; TDD, APIs and Performance).
// A database is a page of kind DATABASE whose dbSchema lists its properties;
// its rows are pages with databaseId set and their values in a properties
// jsonb object keyed by property id (the title property is the row page's
// own title). Rows answer to their database for access (requirePage), so a
// private database's rows stay private.
//
// - Reads (get, rows, row) need read access; every change needs edit access
//   to the database (FRD Permissions: "database editors").
// - A cell edit is one jsonb_set on one key, so two people editing different
//   cells of a row never overwrite each other (FR-47); schema changes lock the
//   database row and rewrite only the affected key of each row.
// - rows loads at most 1,000 rows and filters and sorts in memory
//   (database.query.ts), then returns 100 at a time.
// - Every change emits database.changed (g = the database id) through
//   emitPage, which keeps a private database's notices on its creator's
//   channel (FR-72); creating a non-private database writes DATABASE_CREATED,
//   which is its own notice (FR-70).

type Tx = Prisma.TransactionClient;
type Db = Tx;

type CreateDatabaseInput = z.infer<typeof createDatabaseInputSchema>;
type AddRowInput = z.infer<typeof addDatabaseRowInputSchema>;
type MoveRowInput = z.infer<typeof moveDatabaseRowInputSchema>;
type CreateViewInput = z.infer<typeof createDatabaseViewInputSchema>;
type UpdateViewInput = z.infer<typeof updateDatabaseViewInputSchema>;
type ReorderViewsInput = z.infer<typeof reorderDatabaseViewsInputSchema>;
type RowInput = z.infer<typeof databaseRowInputSchema>;

const WORKSPACE_NOT_FOUND = "Workspace not found.";
const DATABASE_NOT_FOUND = "Database not found.";
const ROW_NOT_FOUND = "Row not found.";
const VIEW_NOT_FOUND = "View not found.";
const NOT_INSIDE = "Databases can't be added inside a template or another database.";
const PAGE_LIMIT = `This workspace has ${MAX_PAGES.toLocaleString("en-US")} pages, the most it can hold.`;
const PROPERTY_LIMIT = `This database has ${MAX_PROPERTIES} properties, the most it can hold.`;
const VIEW_LIMIT = `This database has ${MAX_VIEWS} views, the most it can hold.`;
const PROPERTY_NOT_FOUND = "That property isn't in this database any more.";
const WALK_GUARD = MAX_DEPTH * 5;

export const TITLE_PROPERTY: PropertyDef = { id: "title", name: "Title", type: "title" };

const rowSelect = { id: true, title: true, icon: true, position: true, properties: true, createdAt: true, lastEditedAt: true } as const;
type RowRecord = { id: string; title: string; icon: string | null; position: string; properties: Prisma.JsonValue; createdAt: Date; lastEditedAt: Date | null };

const viewSelect = { id: true, name: true, type: true, filters: true, sorts: true, groupBy: true, hidden: true, cardProps: true, position: true } as const;
type ViewRecord = { id: string; name: string; type: "TABLE" | "BOARD"; filters: Prisma.JsonValue; sorts: Prisma.JsonValue; groupBy: string | null; hidden: string[]; cardProps: string[]; position: string };

const startOfUtcDay = (now: Date) => now.toISOString().slice(0, 10);

function readSchema(value: Prisma.JsonValue | null | undefined): DatabaseSchema {
  const parsed = databaseSchemaSchema.safeParse(value);
  return parsed.success ? parsed.data : { properties: [TITLE_PROPERTY] };
}

function toView(view: ViewRecord): DatabaseViewDef {
  return {
    id: view.id,
    name: view.name,
    type: view.type,
    filters: Array.isArray(view.filters) ? view.filters as unknown as DatabaseFilter[] : [],
    sorts: Array.isArray(view.sorts) ? view.sorts as unknown as DatabaseSort[] : [],
    groupBy: view.groupBy,
    hidden: view.hidden,
    cardProps: view.cardProps,
    position: view.position,
  };
}

const byPosition = <T extends { position: string; id: string }>(a: T, b: T) => comparePositions(a.position, b.position) || comparePositions(a.id, b.id);

// Who hears about a database change: its audience, by its own access.
function audienceOf(database: Pick<AccessiblePage, "id" | "workspaceId" | "access" | "createdById">): PageAudience {
  return { id: database.id, workspaceId: database.workspaceId, access: database.access, createdById: database.createdById };
}

// The database with the caller's permissions; NOT_FOUND unless it is one.
async function requireDatabase(db: Db, userId: string, databaseId: string, mode: "read" | "edit"): Promise<AccessiblePage> {
  const database = await requirePage(db, userId, databaseId, mode);
  if (database.kind !== "DATABASE") throw new AppError("NOT_FOUND", DATABASE_NOT_FOUND);
  return database;
}

// A row and its database, both checked (a row answers to its database).
async function requireRow(db: Db, userId: string, rowId: string, mode: "read" | "edit"): Promise<{ row: AccessiblePage; database: AccessiblePage }> {
  const row = await requirePage(db, userId, rowId, mode);
  if (!row.databaseId) throw new AppError("NOT_FOUND", ROW_NOT_FOUND);
  const database = await requireDatabase(db, userId, row.databaseId, mode);
  return { row, database };
}

// Schema changes and row creation in one database happen one at a time.
async function lockDatabase(tx: Tx, databaseId: string): Promise<DatabaseSchema> {
  const [locked] = await tx.$queryRaw<{ dbSchema: Prisma.JsonValue }[]>`SELECT "dbSchema" FROM "Page" WHERE "id" = ${databaseId} FOR UPDATE`;
  if (!locked) throw new AppError("NOT_FOUND", DATABASE_NOT_FOUND);
  return readSchema(locked.dbSchema);
}

async function saveSchema(tx: Tx, databaseId: string, schema: DatabaseSchema): Promise<void> {
  const checked = databaseSchemaSchema.safeParse(schema);
  if (!checked.success) throw new AppError("BAD_REQUEST", checked.error.issues[0]?.message ?? "That change isn't valid.");
  await tx.page.update({ where: { id: databaseId }, data: { dbSchema: checked.data as unknown as Prisma.InputJsonValue } });
}

// The stored value of a row's cell, if it still fits the property.
function storedValue(properties: Prisma.JsonValue, property: PropertyDef): PropertyValue | null {
  if (!properties || typeof properties !== "object" || Array.isArray(properties)) return null;
  const raw = (properties as Record<string, unknown>)[property.id];
  if (!raw || typeof raw !== "object") return null;
  const checked = checkValue(property, raw as PropertyValue);
  return checked.ok ? checked.value : null;
}

// ---------------------------------------------------------------------------
// Cells as the viewer sees them
// ---------------------------------------------------------------------------

type Lookups = {
  people: Map<string, string>;
  decisions: Map<string, { status: "PROPOSED" | "DECIDED" | "SUPERSEDED"; question: string } | null>;
};

// People and decisions named in these rows, in two queries (TDD, Performance).
async function loadLookups(db: Db, workspaceId: string, schema: DatabaseSchema, rows: readonly RowRecord[]): Promise<Lookups> {
  const personIds = new Set<string>();
  const decisionIds = new Set<string>();
  for (const property of schema.properties) {
    if (property.type !== "person" && property.type !== "decision") continue;
    for (const row of rows) {
      const value = storedValue(row.properties, property);
      if (value?.type === "person") personIds.add(value.value);
      if (value?.type === "decision") decisionIds.add(value.value);
    }
  }
  const [users, decisions] = await Promise.all([
    personIds.size ? db.user.findMany({ where: { id: { in: [...personIds] } }, select: { id: true, name: true, username: true } }) : [],
    decisionIds.size ? db.decision.findMany({ where: { id: { in: [...decisionIds] }, workspaceId }, select: { id: true, status: true, question: true, deletedAt: true } }) : [],
  ]);
  return {
    people: new Map(users.map((user) => [user.id, activityActorLabel(user)])),
    decisions: new Map(decisions.map((decision) => [decision.id, decision.deletedAt ? null : { status: decision.status, question: decision.question }])),
  };
}

function cellFor(property: PropertyDef, row: RowRecord, lookups: Lookups): DatabaseCell | null {
  if (property.type === "createdTime") return { type: "time", value: row.createdAt };
  if (property.type === "lastEditedTime") return { type: "time", value: row.lastEditedAt ?? row.createdAt };
  const value = storedValue(row.properties, property);
  if (!value) return null;
  if (value.type === "person") {
    const label = lookups.people.get(value.value);
    return label ? { type: "personView", value: value.value, label } : null;
  }
  if (value.type === "decision") {
    const decision = lookups.decisions.get(value.value);
    // A deleted decision keeps its cell, which reads "This decision was deleted".
    return { type: "decisionView", value: value.value, status: decision?.status ?? null, question: decision?.question ?? null };
  }
  return value;
}

function toQueryRow(schema: DatabaseSchema, row: RowRecord, lookups: Lookups): QueryRow & { icon: string | null } {
  const cells: Record<string, DatabaseCell | null> = {};
  for (const property of schema.properties) {
    if (property.type === "title") continue;
    cells[property.id] = cellFor(property, row, lookups);
  }
  return { id: row.id, title: row.title, icon: row.icon, position: row.position, createdAt: row.createdAt, lastEditedAt: row.lastEditedAt, cells };
}

function toRow(row: QueryRow & { icon: string | null }): DatabaseRow {
  return { id: row.id, title: row.title, icon: row.icon, position: row.position, cells: row.cells, createdAt: row.createdAt, lastEditedAt: row.lastEditedAt };
}

// Every row of a database in order. Access is the caller's to check.
export async function readDatabaseTable(database: { id: string; workspaceId: string }): Promise<{ schema: DatabaseSchema; rows: DatabaseRow[] }> {
  const [record, records] = await Promise.all([
    prisma.page.findUniqueOrThrow({ where: { id: database.id }, select: { dbSchema: true } }),
    prisma.page.findMany({ where: { databaseId: database.id, archivedAt: null }, select: rowSelect, take: MAX_ROWS * 2 }),
  ]);
  const schema = readSchema(record.dbSchema);
  const lookups = await loadLookups(prisma, database.workspaceId, schema, records);
  return { schema, rows: records.sort(byPosition).map((row) => toRow(toQueryRow(schema, row, lookups))) };
}

async function rowView(db: Db, workspaceId: string, schema: DatabaseSchema, rowId: string): Promise<DatabaseRow> {
  const row = await db.page.findUnique({ where: { id: rowId }, select: rowSelect });
  if (!row) throw new AppError("NOT_FOUND", ROW_NOT_FOUND);
  return toRow(toQueryRow(schema, row, await loadLookups(db, workspaceId, schema, [row])));
}

// ---------------------------------------------------------------------------
// Values the workspace must vouch for
// ---------------------------------------------------------------------------

// A value fit to store in this property: right type and option ids, a person
// who is a member, a decision of the same workspace that isn't deleted.
async function checkCell(db: Db, workspaceId: string, property: PropertyDef, value: PropertyValue | null): Promise<PropertyValue | null> {
  const checked = checkValue(property, value);
  if (!checked.ok) throw new AppError("BAD_REQUEST", checked.message);
  const stored = checked.value;
  if (stored?.type === "person" && !(await getMembershipRole(workspaceId, stored.value))) {
    throw new AppError("BAD_REQUEST", "Choose a member of this workspace.");
  }
  if (stored?.type === "decision") {
    const decision = await db.decision.findFirst({ where: { id: stored.value, workspaceId, deletedAt: null }, select: { id: true } });
    if (!decision) throw new AppError("BAD_REQUEST", "Choose a decision in this workspace.");
  }
  return stored;
}

const jsonValue = (value: PropertyValue) => JSON.stringify(value);

// The tree's lock, shared with the page service: creating under a parent
// waits for moves in the same workspace.
async function lockTree(tx: Tx, workspaceId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`page-tree:${workspaceId}`}))`;
}

async function depthOf(db: Db, pageId: string): Promise<number> {
  const [row] = await db.$queryRaw<{ depth: number }[]>`
    WITH RECURSIVE up AS (
      SELECT "id", "parentId", 1 AS depth FROM "Page" WHERE "id" = ${pageId}
      UNION ALL
      SELECT p."id", p."parentId", up.depth + 1 FROM "Page" p JOIN up ON p."id" = up."parentId" WHERE up.depth < ${WALK_GUARD}
    )
    SELECT max(depth)::int AS depth FROM up`;
  return row?.depth ?? 1;
}

// Cleans views after a property is deleted or changes type: filters that no
// longer apply, sorts, grouping, hidden and card properties that are gone.
async function cleanViews(tx: Tx, databaseId: string, schema: DatabaseSchema): Promise<void> {
  const byId = new Map(schema.properties.map((property) => [property.id, property]));
  const views = await tx.databaseView.findMany({ where: { databaseId }, select: viewSelect });
  for (const record of views) {
    const view = toView(record);
    const filters = view.filters.filter((filter) => {
      const property = byId.get(filter.propertyId);
      return property && filterApplies(property.type, filter.op);
    });
    const sorts = view.sorts.filter((sort) => byId.has(sort.propertyId));
    const groupProperty = view.groupBy ? byId.get(view.groupBy) : null;
    const groupBy = groupProperty && GROUPABLE_TYPES.includes(groupProperty.type) ? view.groupBy : null;
    const hidden = view.hidden.filter((id) => byId.has(id));
    const cardProps = view.cardProps.filter((id) => byId.has(id));
    if (filters.length === view.filters.length && sorts.length === view.sorts.length && groupBy === view.groupBy
      && hidden.length === view.hidden.length && cardProps.length === view.cardProps.length) continue;
    await tx.databaseView.update({
      where: { id: view.id },
      data: { filters: filters as unknown as Prisma.InputJsonValue, sorts: sorts as unknown as Prisma.InputJsonValue, groupBy, hidden, cardProps },
    });
  }
}

// Rewrites one property's value in each listed row, touching only that key,
// so concurrent edits to other cells survive (FR-47).
async function rewriteCells(tx: Tx, propertyId: string, changes: { id: string; value: PropertyValue | null }[]): Promise<void> {
  if (!changes.length) return;
  const ids = changes.map((change) => change.id);
  const values = changes.map((change) => (change.value ? jsonValue(change.value) : null));
  await tx.$executeRaw`
    UPDATE "Page" AS p SET "properties" = CASE
        WHEN v.value IS NULL THEN coalesce(p."properties", '{}'::jsonb) - ${propertyId}::text
        ELSE jsonb_set(coalesce(p."properties", '{}'::jsonb), ARRAY[${propertyId}::text], v.value::jsonb)
      END
    FROM (SELECT unnest(${ids}::text[]) AS id, unnest(${values}::text[]) AS value) AS v
    WHERE p."id" = v.id`;
}

function pickView(views: readonly DatabaseViewDef[], viewId: string): DatabaseViewDef {
  const view = views.find((candidate) => candidate.id === viewId);
  if (!view) throw new AppError("NOT_FOUND", VIEW_NOT_FOUND);
  return view;
}

// Checks a view's settings against the schema (FR-48 to FR-50).
function checkViewSettings(schema: DatabaseSchema, input: UpdateViewInput): void {
  const byId = new Map(schema.properties.map((property) => [property.id, property]));
  checkQuery(schema, input.filters ?? [], input.sorts ?? []);
  if (input.groupBy) {
    const property = byId.get(input.groupBy);
    if (!property || !GROUPABLE_TYPES.includes(property.type)) throw new AppError("BAD_REQUEST", "Group a board by a select, person or checkbox property.");
  }
  for (const id of [...(input.hidden ?? []), ...(input.cardProps ?? [])]) {
    if (!byId.has(id)) throw new AppError("BAD_REQUEST", PROPERTY_NOT_FOUND);
  }
  if (input.hidden?.includes(TITLE_PROPERTY.id) || input.hidden?.some((id) => byId.get(id)?.type === "title")) {
    throw new AppError("BAD_REQUEST", "The title is always shown.");
  }
}

// The first property a board can group by, for a new board view.
const defaultGroupBy = (schema: DatabaseSchema) => schema.properties.find((property) => GROUPABLE_TYPES.includes(property.type))?.id ?? null;

export const databaseService = {
  // FR-44: a database page with a Title property and a "Table" view, at the
  // top level, under Private, or inside a page the member can edit.
  async create(userId: string, input: CreateDatabaseInput): Promise<{ id: string }> {
    if (!(await getMembershipRole(input.workspaceId, userId))) throw new AppError("NOT_FOUND", WORKSPACE_NOT_FOUND);
    // H7 FR-17: creating pages and databases is a capability.
    await requireCapability(input.workspaceId, userId, "CREATE_PAGE", "database.create");
    return prisma.$transaction(async (tx) => {
      await lockTree(tx, input.workspaceId);
      let access: PageAccess = input.private ? "PRIVATE" : "WORKSPACE";
      let parentId: string | null = null;
      if (input.parentId) {
        const parent = await requirePage(tx, userId, input.parentId, "edit", { workspaceId: input.workspaceId });
        if (parent.isTemplate || parent.kind === "DATABASE" || parent.databaseId) throw new AppError("BAD_REQUEST", NOT_INSIDE);
        if ((await depthOf(tx, parent.id)) + 1 > MAX_DEPTH) throw new AppError("BAD_REQUEST", ERROR_COPY.moveDepth);
        access = parent.access;
        parentId = parent.id;
      }
      if (await tx.page.count({ where: { workspaceId: input.workspaceId } }) >= MAX_PAGES) throw new AppError("BAD_REQUEST", PAGE_LIMIT);
      const last = await tx.page.findFirst({
        where: {
          workspaceId: input.workspaceId, parentId, databaseId: null,
          ...(parentId ? {} : access === "PRIVATE" ? { access: "PRIVATE", createdById: userId } : { access: { not: "PRIVATE" } }),
        },
        orderBy: [{ position: "desc" }, { id: "desc" }],
        select: { position: true },
      });
      const label = await memberLabel(tx, userId);
      const title = input.title ?? "";
      const schema: DatabaseSchema = { properties: [TITLE_PROPERTY] };
      const database = await tx.page.create({
        data: {
          workspaceId: input.workspaceId, kind: "DATABASE", parentId, position: positionBetween(last?.position ?? null, null), title, access,
          createdById: userId, createdByLabel: label, ownerId: userId, dbSchema: schema as unknown as Prisma.InputJsonValue,
        },
        select: { id: true, workspaceId: true, access: true, createdById: true },
      });
      await tx.databaseView.create({
        data: { workspaceId: input.workspaceId, databaseId: database.id, name: "Table", type: "TABLE", position: positionBetween(null, null), createdById: userId },
      });
      if (access === "PRIVATE") emitPage(database, "page.changed", { by: userId });
      else await recordActivity(tx, { workspaceId: input.workspaceId, actorUserId: userId, actorLabel: label, kind: "DATABASE_CREATED", subjectType: "PAGE", subjectId: database.id, summary: { title, private: false } });
      return { id: database.id };
    });
  },

  // The schema, the shared views in order, the row count and whether the
  // viewer may change them (FR-45, FR-50).
  async get(userId: string, input: { databaseId: string }): Promise<DatabaseInfo> {
    const database = await requireDatabase(prisma, userId, input.databaseId, "read");
    const [record, views, rowCount] = await Promise.all([
      prisma.page.findUniqueOrThrow({ where: { id: database.id }, select: { dbSchema: true } }),
      prisma.databaseView.findMany({ where: { databaseId: database.id }, select: viewSelect }),
      prisma.page.count({ where: { databaseId: database.id, archivedAt: null } }),
    ]);
    return {
      id: database.id,
      workspaceId: database.workspaceId,
      title: database.title,
      icon: database.icon,
      schema: readSchema(record.dbSchema),
      views: views.map(toView).sort(byPosition),
      rowCount,
      canEdit: database.viewer.canEdit,
    };
  },

  // FR-45: one change at a time. A type change that would clear values is
  // refused with the count ("Changing Priority to Number clears 4 values that
  // aren't numbers.") until it is confirmed.
  async updateSchema(userId: string, input: UpdateDatabaseSchemaInput): Promise<DatabaseInfo> {
    const database = await requireDatabase(prisma, userId, input.databaseId, "edit");
    const change = input.change;
    await prisma.$transaction(async (tx) => {
      const schema = await lockDatabase(tx, database.id);
      const properties = [...schema.properties];
      const index = "propertyId" in change ? properties.findIndex((property) => property.id === change.propertyId) : -1;
      const current = index >= 0 ? properties[index]! : null;
      if ("propertyId" in change && !current) throw new AppError("NOT_FOUND", PROPERTY_NOT_FOUND);

      switch (change.op) {
        case "add": {
          if (properties.length >= MAX_PROPERTIES) throw new AppError("BAD_REQUEST", PROPERTY_LIMIT);
          properties.push(newProperty(change.name, change.type, properties.map((property) => property.id)));
          await saveSchema(tx, database.id, { properties });
          return;
        }
        case "rename": {
          properties[index] = { ...current!, name: change.name };
          await saveSchema(tx, database.id, { properties });
          return;
        }
        case "reorder": {
          const ids = new Set(change.propertyIds);
          if (ids.size !== properties.length || properties.some((property) => !ids.has(property.id))) {
            throw new AppError("BAD_REQUEST", "List every property once to reorder them.");
          }
          const byId = new Map(properties.map((property) => [property.id, property]));
          await saveSchema(tx, database.id, { properties: change.propertyIds.map((id) => byId.get(id)!) });
          return;
        }
        case "delete": {
          if (current!.type === "title") throw new AppError("BAD_REQUEST", "A database keeps its title property.");
          properties.splice(index, 1);
          await saveSchema(tx, database.id, { properties });
          await tx.$executeRaw`UPDATE "Page" SET "properties" = "properties" - ${current!.id}::text WHERE "databaseId" = ${database.id} AND "properties" IS NOT NULL`;
          await cleanViews(tx, database.id, { properties });
          return;
        }
        case "setFormat": {
          const fits = current!.type === "number" ? change.format === "plain" || change.format === "percent"
            : current!.type === "date" ? change.format === "date" || change.format === "dateTime" : false;
          if (!fits) throw new AppError("BAD_REQUEST", `${current!.name} doesn't take that format.`);
          properties[index] = { ...current!, format: change.format };
          await saveSchema(tx, database.id, { properties });
          return;
        }
        case "setOptions": {
          if (!hasOptions(current!.type)) throw new AppError("BAD_REQUEST", `${current!.name} has no options.`);
          const ids = new Set(change.options.map((option) => option.id));
          if (ids.size !== change.options.length) throw new AppError("BAD_REQUEST", "Each option needs its own id.");
          const next = { ...current!, options: change.options };
          properties[index] = next;
          await saveSchema(tx, database.id, { properties });
          // Values naming a removed option lose it.
          const rows = await tx.page.findMany({ where: { databaseId: database.id }, select: { id: true, properties: true } });
          const changes: { id: string; value: PropertyValue | null }[] = [];
          for (const row of rows) {
            const raw = row.properties && typeof row.properties === "object" && !Array.isArray(row.properties) ? (row.properties as Record<string, unknown>)[current!.id] as PropertyValue | undefined : undefined;
            if (!raw) continue;
            if (raw.type === "select" && !ids.has(raw.value)) changes.push({ id: row.id, value: null });
            if (raw.type === "multiSelect" && raw.value.some((id) => !ids.has(id))) {
              const kept = raw.value.filter((id) => ids.has(id));
              changes.push({ id: row.id, value: kept.length ? { type: "multiSelect", value: kept } : null });
            }
          }
          await rewriteCells(tx, current!.id, changes);
          return;
        }
        case "retype": {
          if (current!.type === "title") throw new AppError("BAD_REQUEST", "The title property keeps its type.");
          if (current!.type === change.type) return;
          const rows = await tx.page.findMany({ where: { databaseId: database.id }, select: { id: true, properties: true } });
          const values = rows.map((row) => ({ id: row.id, value: storedValue(row.properties, current!) }));
          const texts = values.flatMap(({ value }) => (value?.type === "text" ? [value.value] : []));
          const plan = planRetype(current!, change.type, texts);
          const changes = values.filter(({ value }) => value !== null).map(({ id, value }) => ({ id, value: plan.convert(value) }));
          const cleared = changes.filter((entry) => entry.value === null).length;
          if (cleared > 0 && !change.confirm) throw new AppError("CONFLICT", retypeNotice(current!.name, change.type, cleared));
          properties[index] = plan.property;
          await saveSchema(tx, database.id, { properties });
          await rewriteCells(tx, current!.id, changes);
          await cleanViews(tx, database.id, { properties });
          return;
        }
      }
    });
    emitPage(audienceOf(database), "database.changed", { by: userId }, database.id);
    return databaseService.get(userId, { databaseId: database.id });
  },

  // FR-48: a view's (or ad hoc) filters and sorts over every row, 100 at a time.
  async rows(userId: string, input: DatabaseRowsInput): Promise<DatabaseRowsResult> {
    const database = await requireDatabase(prisma, userId, input.databaseId, "read");
    const [record, views, records] = await Promise.all([
      prisma.page.findUniqueOrThrow({ where: { id: database.id }, select: { dbSchema: true } }),
      input.viewId ? prisma.databaseView.findMany({ where: { databaseId: database.id }, select: viewSelect }) : Promise.resolve([] as ViewRecord[]),
      prisma.page.findMany({ where: { databaseId: database.id, archivedAt: null }, select: rowSelect, take: MAX_ROWS * 2 }),
    ]);
    const schema = readSchema(record.dbSchema);
    const view = input.viewId ? pickView(views.map(toView), input.viewId) : null;
    const filters = input.filters ?? view?.filters ?? [];
    const sorts = input.sorts ?? view?.sorts ?? [];
    checkQuery(schema, filters, sorts);
    const lookups = await loadLookups(prisma, database.workspaceId, schema, records);
    const all = records.map((row) => toQueryRow(schema, row, lookups));
    const filtered = sortRows(schema, filterRows(schema, all, filters, { userId, today: startOfUtcDay(new Date()) }), sorts) as (QueryRow & { icon: string | null })[];
    const offset = decodeOffset(input.cursor);
    const page = filtered.slice(offset, offset + input.take);
    const next = offset + input.take;
    return { rows: page.map(toRow), nextCursor: next < filtered.length ? String(next) : null, total: filtered.length };
  },

  // One row with its cells, for a row opened as a page (FR-46).
  async row(userId: string, input: RowInput): Promise<DatabaseRow> {
    const { database } = await requireRow(prisma, userId, input.rowId, "read");
    if (database.id !== input.databaseId) throw new AppError("NOT_FOUND", ROW_NOT_FOUND);
    const record = await prisma.page.findUniqueOrThrow({ where: { id: database.id }, select: { dbSchema: true } });
    return rowView(prisma, database.workspaceId, readSchema(record.dbSchema), input.rowId);
  },

  // Every row in table order with its cells as the reader sees them, for
  // "Export as CSV" and the account export (FR-74).
  async table(userId: string, input: { databaseId: string }): Promise<{ database: AccessiblePage; schema: DatabaseSchema; rows: DatabaseRow[] }> {
    const database = await requireDatabase(prisma, userId, input.databaseId, "read");
    return { database, ...await readDatabaseTable(database) };
  },

  // FR-46: a new row (up to 1,000), after a given row or at the end, with
  // optional first values (the board column a card is added to).
  async addRow(userId: string, input: AddRowInput): Promise<DatabaseRow> {
    const database = await requireDatabase(prisma, userId, input.databaseId, "edit");
    const result = await prisma.$transaction(async (tx) => {
      const schema = await lockDatabase(tx, database.id);
      if (await tx.page.count({ where: { databaseId: database.id, archivedAt: null } }) >= MAX_ROWS) throw new AppError("BAD_REQUEST", ERROR_COPY.rowLimit);
      if (await tx.page.count({ where: { workspaceId: database.workspaceId } }) >= MAX_PAGES) throw new AppError("BAD_REQUEST", PAGE_LIMIT);
      const byId = new Map(schema.properties.map((property) => [property.id, property]));
      const properties: Record<string, PropertyValue> = {};
      for (const [propertyId, value] of Object.entries(input.values ?? {})) {
        const property = byId.get(propertyId);
        if (!property) throw new AppError("BAD_REQUEST", PROPERTY_NOT_FOUND);
        if (property.type === "title") continue;
        const stored = await checkCell(tx, database.workspaceId, property, value);
        if (stored) properties[propertyId] = stored;
      }
      const siblings = await tx.page.findMany({ where: { databaseId: database.id, archivedAt: null }, select: { id: true, position: true } });
      siblings.sort(byPosition);
      const afterIndex = input.afterId ? siblings.findIndex((row) => row.id === input.afterId) : -1;
      const before = afterIndex >= 0 ? siblings[afterIndex]!.position : siblings.at(-1)?.position ?? null;
      const after = afterIndex >= 0 ? siblings[afterIndex + 1]?.position ?? null : null;
      const position = before !== null && after !== null && before >= after ? positionBetween(before, null) : positionBetween(before, after);
      const label = await memberLabel(tx, userId);
      const created = await tx.page.create({
        data: {
          workspaceId: database.workspaceId, databaseId: database.id, position, title: input.title ?? "",
          // Access comes from the database (page.access.ts); the row's own stays Workspace.
          access: "WORKSPACE", createdById: userId, createdByLabel: label, ownerId: userId,
          properties: properties as unknown as Prisma.InputJsonValue,
        },
        select: { id: true },
      });
      return { id: created.id, schema };
    });
    emitPage(audienceOf(database), "database.changed", { by: userId }, database.id);
    return rowView(prisma, database.workspaceId, result.schema, result.id);
  },

  // FR-46, FR-47: one cell, as one jsonb_set on its key. The title cell is
  // the row page's title.
  async setCell(userId: string, input: SetDatabaseCellInput): Promise<DatabaseRow> {
    const { row, database } = await requireRow(prisma, userId, input.rowId, "edit");
    const record = await prisma.page.findUniqueOrThrow({ where: { id: database.id }, select: { dbSchema: true } });
    const schema = readSchema(record.dbSchema);
    const property = schema.properties.find((candidate) => candidate.id === input.propertyId);
    if (!property) throw new AppError("NOT_FOUND", PROPERTY_NOT_FOUND);
    if (isReadOnlyType(property.type)) throw new AppError("BAD_REQUEST", `${property.name} is filled in automatically.`);
    const stored = await checkCell(prisma, database.workspaceId, property, input.value);
    const label = await memberLabel(prisma, userId);
    if (property.type === "title") {
      const title = stored?.type === "text" ? stored.value.trim() : "";
      await prisma.page.update({ where: { id: row.id }, data: { title, lastEditedAt: new Date(), lastEditedById: userId, lastEditedLabel: label } });
      // The row's own page shows its title too.
      emitPage({ ...audienceOf(database), id: row.id }, "page.changed", { by: userId }, row.id);
    } else if (stored) {
      await prisma.$executeRaw`
        UPDATE "Page" SET "properties" = jsonb_set(coalesce("properties", '{}'::jsonb), ARRAY[${property.id}::text], ${jsonValue(stored)}::jsonb),
          "lastEditedAt" = now(), "lastEditedById" = ${userId}, "lastEditedLabel" = ${label}
        WHERE "id" = ${row.id}`;
    } else {
      await prisma.$executeRaw`
        UPDATE "Page" SET "properties" = coalesce("properties", '{}'::jsonb) - ${property.id}::text,
          "lastEditedAt" = now(), "lastEditedById" = ${userId}, "lastEditedLabel" = ${label}
        WHERE "id" = ${row.id}`;
    }
    emitPage(audienceOf(database), "database.changed", { by: userId }, database.id);
    return rowView(prisma, database.workspaceId, schema, row.id);
  },

  // FR-46: between two rows (when no sort applies; the client offers it then).
  async moveRow(userId: string, input: MoveRowInput): Promise<{ ok: true }> {
    const { row, database } = await requireRow(prisma, userId, input.rowId, "edit");
    const siblings = (await prisma.page.findMany({ where: { databaseId: database.id, archivedAt: null, id: { not: row.id } }, select: { id: true, position: true } })).sort(byPosition);
    const afterIndex = input.afterId ? siblings.findIndex((sibling) => sibling.id === input.afterId) : -1;
    const beforeIndex = input.beforeId ? siblings.findIndex((sibling) => sibling.id === input.beforeId) : -1;
    if ((input.afterId && afterIndex < 0) || (input.beforeId && beforeIndex < 0)) throw new AppError("NOT_FOUND", ROW_NOT_FOUND);
    let before: string | null;
    let after: string | null;
    if (afterIndex >= 0) {
      before = siblings[afterIndex]!.position;
      after = siblings[afterIndex + 1]?.position ?? null;
    } else if (beforeIndex >= 0) {
      before = siblings[beforeIndex - 1]?.position ?? null;
      after = siblings[beforeIndex]!.position;
    } else {
      // Neither: to the top.
      before = null;
      after = siblings[0]?.position ?? null;
    }
    const position = before !== null && after !== null && before >= after ? positionBetween(before, null) : positionBetween(before, after);
    await prisma.page.update({ where: { id: row.id }, data: { position } });
    emitPage(audienceOf(database), "database.changed", { by: userId }, database.id);
    return { ok: true };
  },

  // FR-50: up to 20 shared views; a new board groups by the first select,
  // person or checkbox property.
  async createView(userId: string, input: CreateViewInput): Promise<DatabaseViewDef> {
    const database = await requireDatabase(prisma, userId, input.databaseId, "edit");
    const view = await prisma.$transaction(async (tx) => {
      const schema = await lockDatabase(tx, database.id);
      const views = await tx.databaseView.findMany({ where: { databaseId: database.id }, select: { id: true, position: true } });
      if (views.length >= MAX_VIEWS) throw new AppError("BAD_REQUEST", VIEW_LIMIT);
      const last = views.sort(byPosition).at(-1)?.position ?? null;
      return tx.databaseView.create({
        data: {
          workspaceId: database.workspaceId, databaseId: database.id, name: input.name, type: input.type, position: positionBetween(last, null),
          groupBy: input.type === "BOARD" ? defaultGroupBy(schema) : null, createdById: userId,
        },
        select: viewSelect,
      });
    });
    emitPage(audienceOf(database), "database.changed", { by: userId }, database.id);
    return toView(view);
  },

  async updateView(userId: string, input: UpdateViewInput): Promise<DatabaseViewDef> {
    const existing = await prisma.databaseView.findUnique({ where: { id: input.viewId }, select: { databaseId: true, type: true, groupBy: true } });
    if (!existing) throw new AppError("NOT_FOUND", VIEW_NOT_FOUND);
    // NOT_FOUND for views of databases the caller can't read.
    const database = await requireDatabase(prisma, userId, existing.databaseId, "edit");
    const record = await prisma.page.findUniqueOrThrow({ where: { id: database.id }, select: { dbSchema: true } });
    const schema = readSchema(record.dbSchema);
    const type = input.type ?? existing.type;
    checkViewSettings(schema, input);
    const groupBy = input.groupBy !== undefined ? input.groupBy : type === "BOARD" && !existing.groupBy ? defaultGroupBy(schema) : undefined;
    const view = await prisma.databaseView.update({
      where: { id: input.viewId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.type !== undefined ? { type: input.type } : {}),
        ...(input.filters !== undefined ? { filters: input.filters as unknown as Prisma.InputJsonValue } : {}),
        ...(input.sorts !== undefined ? { sorts: input.sorts as unknown as Prisma.InputJsonValue } : {}),
        ...(groupBy !== undefined ? { groupBy } : {}),
        ...(input.hidden !== undefined ? { hidden: [...new Set(input.hidden)] } : {}),
        ...(input.cardProps !== undefined ? { cardProps: [...new Set(input.cardProps)] } : {}),
      },
      select: viewSelect,
    });
    emitPage(audienceOf(database), "database.changed", { by: userId }, database.id);
    return toView(view);
  },

  async deleteView(userId: string, input: { viewId: string }): Promise<{ ok: true }> {
    const existing = await prisma.databaseView.findUnique({ where: { id: input.viewId }, select: { databaseId: true } });
    if (!existing) throw new AppError("NOT_FOUND", VIEW_NOT_FOUND);
    const database = await requireDatabase(prisma, userId, existing.databaseId, "edit");
    await prisma.$transaction(async (tx) => {
      await lockDatabase(tx, database.id);
      if (await tx.databaseView.count({ where: { databaseId: database.id } }) <= 1) throw new AppError("BAD_REQUEST", "A database keeps at least one view.");
      await tx.databaseView.delete({ where: { id: input.viewId } });
    });
    emitPage(audienceOf(database), "database.changed", { by: userId }, database.id);
    return { ok: true };
  },

  async reorderViews(userId: string, input: ReorderViewsInput): Promise<{ ok: true }> {
    const database = await requireDatabase(prisma, userId, input.databaseId, "edit");
    await prisma.$transaction(async (tx) => {
      await lockDatabase(tx, database.id);
      const views = await tx.databaseView.findMany({ where: { databaseId: database.id }, select: { id: true } });
      const ids = new Set(views.map((view) => view.id));
      if (ids.size !== input.viewIds.length || input.viewIds.some((id) => !ids.has(id))) throw new AppError("BAD_REQUEST", "List every view once to reorder them.");
      const positions = positionsBetween(null, null, input.viewIds.length);
      for (const [index, id] of input.viewIds.entries()) await tx.databaseView.update({ where: { id }, data: { position: positions[index]! } });
    });
    emitPage(audienceOf(database), "database.changed", { by: userId }, database.id);
    return { ok: true };
  },
};

function decodeOffset(cursor: string | undefined): number {
  if (!cursor) return 0;
  const offset = Number(cursor);
  if (!Number.isInteger(offset) || offset < 0 || offset > DATABASE_LIMITS.rows * 2) throw new AppError("BAD_REQUEST", "That page of rows is no longer available.");
  return offset;
}
