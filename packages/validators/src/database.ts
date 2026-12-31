import { z } from "zod";

import { dateOnlySchema } from "./decision";

const id = z.string().cuid();

// Databases (knowledge FRD, FR-44 to FR-51): a page of kind DATABASE with a
// property schema; rows are pages with a properties object. Values are checked
// per type here and again on the server (lib/pages/database/values.ts).
export const DATABASE_LIMITS = {
  properties: 30,
  options: 50,
  optionLabel: 60,
  text: 2000,
  rows: 1000,
  views: 20,
  viewName: 60,
  filters: 10,
  sorts: 3,
  cardProps: 3,
  pageSize: 100,
} as const;

export const PROPERTY_TYPES = [
  "title", "text", "number", "select", "multiSelect", "person", "date", "checkbox", "url", "decision", "createdTime", "lastEditedTime",
] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];
// Read-only types (FR-45): computed from the row.
export const READ_ONLY_PROPERTY_TYPES: readonly PropertyType[] = ["createdTime", "lastEditedTime"];
export const OPTION_COLORS = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const;
export type OptionColor = (typeof OPTION_COLORS)[number];

// Short stable ids for properties and options ("p_k3j2"), unique in a schema.
export const propertyIdSchema = z.string().min(1).max(24).regex(/^[A-Za-z0-9_-]+$/);

export const selectOptionSchema = z.object({
  id: propertyIdSchema,
  label: z.string().trim().min(1, "Name the option.").max(DATABASE_LIMITS.optionLabel),
  color: z.enum(OPTION_COLORS),
}).strict();

export const propertyDefSchema = z.object({
  id: propertyIdSchema,
  name: z.string().trim().min(1, "Name the property.").max(60),
  type: z.enum(PROPERTY_TYPES),
  options: z.array(selectOptionSchema).max(DATABASE_LIMITS.options).optional(),
  // number: "plain" | "percent"; date: whether a time is kept.
  format: z.enum(["plain", "percent", "date", "dateTime"]).optional(),
}).strict();

export const databaseSchemaSchema = z.object({
  properties: z.array(propertyDefSchema).min(1).max(DATABASE_LIMITS.properties),
}).strict().refine((schema) => schema.properties.filter((property) => property.type === "title").length === 1, { message: "A database has exactly one title property." })
  .refine((schema) => new Set(schema.properties.map((property) => property.id)).size === schema.properties.length, { message: "Each property needs its own id." });

export type SelectOption = z.infer<typeof selectOptionSchema>;
export type PropertyDef = z.infer<typeof propertyDefSchema>;
export type DatabaseSchema = z.infer<typeof databaseSchemaSchema>;

// A cell value, discriminated by type. null clears a cell.
export const propertyValueSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), value: z.string().max(DATABASE_LIMITS.text) }),
  z.object({ type: z.literal("number"), value: z.number().finite() }),
  z.object({ type: z.literal("select"), value: propertyIdSchema }),
  z.object({ type: z.literal("multiSelect"), value: z.array(propertyIdSchema).max(DATABASE_LIMITS.options) }),
  z.object({ type: z.literal("person"), value: id }),
  z.object({ type: z.literal("date"), value: dateOnlySchema, time: z.string().regex(/^\d{2}:\d{2}$/).optional() }),
  z.object({ type: z.literal("checkbox"), value: z.boolean() }),
  z.object({ type: z.literal("url"), value: z.string().trim().url().max(2000).refine((url) => /^https?:\/\//i.test(url), "Use an http or https address.") }),
  z.object({ type: z.literal("decision"), value: id }),
]);
export type PropertyValue = z.infer<typeof propertyValueSchema>;

export const FILTER_OPS = ["contains", "is", "isNot", "isEmpty", "eq", "neq", "lt", "gt", "before", "after", "on", "pastWeek", "nextWeek", "isMe", "statusIs"] as const;
export type FilterOp = (typeof FILTER_OPS)[number];

export const databaseFilterSchema = z.object({
  propertyId: propertyIdSchema,
  op: z.enum(FILTER_OPS),
  value: z.union([z.string().max(DATABASE_LIMITS.text), z.number().finite(), z.boolean(), z.null()]).optional(),
}).strict();
export const databaseSortSchema = z.object({
  propertyId: propertyIdSchema,
  direction: z.enum(["asc", "desc"]),
}).strict();
export type DatabaseFilter = z.infer<typeof databaseFilterSchema>;
export type DatabaseSort = z.infer<typeof databaseSortSchema>;

const filters = z.array(databaseFilterSchema).max(DATABASE_LIMITS.filters);
const sorts = z.array(databaseSortSchema).max(DATABASE_LIMITS.sorts);
const viewName = z.string().trim().min(1, "Name the view.").max(DATABASE_LIMITS.viewName);

export const createDatabaseInputSchema = z.object({
  workspaceId: id,
  parentId: id.nullable().optional(),
  private: z.boolean().default(false),
  title: z.string().trim().max(200).optional(),
});

export const databaseRefInputSchema = z.object({ databaseId: id });

// One schema change at a time (FR-45); a retype that clears values needs confirm.
export const updateDatabaseSchemaInputSchema = z.object({
  databaseId: id,
  change: z.discriminatedUnion("op", [
    z.object({ op: z.literal("add"), name: z.string().trim().min(1).max(60), type: z.enum(PROPERTY_TYPES).exclude(["title"]) }),
    z.object({ op: z.literal("rename"), propertyId: propertyIdSchema, name: z.string().trim().min(1).max(60) }),
    z.object({ op: z.literal("reorder"), propertyIds: z.array(propertyIdSchema).min(1).max(DATABASE_LIMITS.properties) }),
    z.object({ op: z.literal("retype"), propertyId: propertyIdSchema, type: z.enum(PROPERTY_TYPES).exclude(["title"]), confirm: z.boolean().default(false) }),
    z.object({ op: z.literal("delete"), propertyId: propertyIdSchema }),
    z.object({ op: z.literal("setOptions"), propertyId: propertyIdSchema, options: z.array(selectOptionSchema).max(DATABASE_LIMITS.options) }),
    z.object({ op: z.literal("setFormat"), propertyId: propertyIdSchema, format: z.enum(["plain", "percent", "date", "dateTime"]) }),
  ]),
});

export const databaseRowsInputSchema = z.object({
  databaseId: id,
  // A saved view, or ad hoc filters and sorts.
  viewId: id.optional(),
  filters: filters.optional(),
  sorts: sorts.optional(),
  cursor: z.string().max(200).optional(),
  take: z.number().int().min(1).max(DATABASE_LIMITS.pageSize).default(DATABASE_LIMITS.pageSize),
});

// One row with its cells, for a row opened as a page (FR-46).
export const databaseRowInputSchema = z.object({ databaseId: id, rowId: id });

export const addDatabaseRowInputSchema = z.object({
  databaseId: id,
  title: z.string().trim().max(200).optional(),
  // Initial values, for example the board column a card is added to.
  values: z.record(propertyIdSchema, propertyValueSchema.nullable()).optional(),
  afterId: id.nullable().optional(),
});

export const setDatabaseCellInputSchema = z.object({
  rowId: id,
  propertyId: propertyIdSchema,
  value: propertyValueSchema.nullable(),
});

export const moveDatabaseRowInputSchema = z.object({
  rowId: id,
  afterId: id.nullable().optional(),
  beforeId: id.nullable().optional(),
});

export const createDatabaseViewInputSchema = z.object({
  databaseId: id,
  name: viewName,
  type: z.enum(["TABLE", "BOARD"]).default("TABLE"),
});

export const updateDatabaseViewInputSchema = z.object({
  viewId: id,
  name: viewName.optional(),
  type: z.enum(["TABLE", "BOARD"]).optional(),
  filters: filters.optional(),
  sorts: sorts.optional(),
  groupBy: propertyIdSchema.nullable().optional(),
  hidden: z.array(propertyIdSchema).max(DATABASE_LIMITS.properties).optional(),
  cardProps: z.array(propertyIdSchema).max(DATABASE_LIMITS.cardProps).optional(),
});

export const databaseViewRefInputSchema = z.object({ viewId: id });

export const reorderDatabaseViewsInputSchema = z.object({
  databaseId: id,
  viewIds: z.array(id).min(1).max(DATABASE_LIMITS.views).refine((ids) => new Set(ids).size === ids.length, { message: "Each view can be listed once." }),
});

// ---------------------------------------------------------------------------
// Output types
// ---------------------------------------------------------------------------

export type DatabaseViewDef = {
  id: string;
  name: string;
  type: "TABLE" | "BOARD";
  filters: DatabaseFilter[];
  sorts: DatabaseSort[];
  groupBy: string | null;
  hidden: string[];
  cardProps: string[];
  position: string;
};

export type DatabaseInfo = {
  id: string;
  workspaceId: string;
  title: string;
  icon: string | null;
  schema: DatabaseSchema;
  views: DatabaseViewDef[];
  rowCount: number;
  canEdit: boolean;
};

// A decision cell shows its current status and question (FR-51).
export type DatabaseCell =
  | PropertyValue
  | { type: "decisionView"; value: string; status: "PROPOSED" | "DECIDED" | "SUPERSEDED" | null; question: string | null }
  | { type: "personView"; value: string; label: string }
  | { type: "time"; value: Date };

export type DatabaseRow = {
  id: string;
  title: string;
  icon: string | null;
  position: string;
  cells: Record<string, DatabaseCell | null>;
  createdAt: Date;
  lastEditedAt: Date | null;
};

export type DatabaseRowsResult = { rows: DatabaseRow[]; nextCursor: string | null; total: number };

export type UpdateDatabaseSchemaInput = z.infer<typeof updateDatabaseSchemaInputSchema>;
export type DatabaseRowsInput = z.infer<typeof databaseRowsInputSchema>;
export type SetDatabaseCellInput = z.infer<typeof setDatabaseCellInputSchema>;
