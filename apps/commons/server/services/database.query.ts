import type { DatabaseCell, DatabaseFilter, DatabaseSchema, DatabaseSort, PropertyDef } from "@repo/validators/database";

import { comparePositions } from "../../lib/pages/order";
import { VALUELESS_OPS, filterApplies } from "../../lib/pages/database/values";
import { AppError } from "../errors/app-error";

// Filters and sorts over a database's rows (knowledge FRD, FR-48, FR-51;
// TDD, Performance). A database holds at most 1,000 rows, so the service
// loads them once and this module filters and sorts in memory with typed
// comparators: every filter must match, sorts apply in order, and rows
// without a value always sort last. Pure, so it is cheap to reason about and
// the real-database suite times it over 1,000 rows (NFR-3).

export type QueryRow = {
  id: string;
  title: string;
  position: string;
  createdAt: Date;
  lastEditedAt: Date | null;
  cells: Record<string, DatabaseCell | null>;
};

export type QueryContext = {
  userId: string;
  // Today as "yyyy-mm-dd" (UTC), for "past week" and "next week".
  today: string;
};

const DAY_MS = 24 * 60 * 60 * 1000;

function shiftDay(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

// The ISO day a date or time cell falls on (UTC, as stored).
function dayOf(cell: DatabaseCell | null): string | null {
  if (!cell) return null;
  if (cell.type === "date") return cell.value;
  if (cell.type === "time") return new Date(cell.value).toISOString().slice(0, 10);
  return null;
}

function textOf(property: PropertyDef, row: QueryRow): string | null {
  if (property.type === "title") return row.title.trim() ? row.title : null;
  const cell = row.cells[property.id];
  if (!cell) return null;
  if (cell.type === "text" || cell.type === "url") return cell.value;
  return null;
}

const isEmpty = (property: PropertyDef, row: QueryRow) => property.type === "title" ? !row.title.trim() : !row.cells[property.id];

// The filter's value as the property needs it, or undefined when the member
// has not filled it in yet (an unfinished filter matches every row).
function operand(filter: DatabaseFilter): string | number | boolean | undefined {
  const value = filter.value;
  if (value === null || value === undefined || value === "") return undefined;
  return value;
}

function matches(property: PropertyDef, filter: DatabaseFilter, row: QueryRow, context: QueryContext): boolean {
  if (filter.op === "isEmpty") return isEmpty(property, row);
  const cell = property.type === "title" ? null : row.cells[property.id] ?? null;
  if (filter.op === "isMe") return cell?.type === "personView" && cell.value === context.userId;
  if (filter.op === "pastWeek" || filter.op === "nextWeek") {
    const day = dayOf(cell);
    if (!day) return false;
    return filter.op === "pastWeek"
      ? day >= shiftDay(context.today, -7) && day <= context.today
      : day >= context.today && day <= shiftDay(context.today, 7);
  }
  const value = operand(filter);
  if (value === undefined) return true;
  switch (property.type) {
    case "title":
    case "text":
    case "url": {
      const text = textOf(property, row);
      const wanted = String(value).trim().toLowerCase();
      if (filter.op === "contains") return Boolean(text?.toLowerCase().includes(wanted));
      return text?.trim().toLowerCase() === wanted;
    }
    case "number": {
      if (cell?.type !== "number") return filter.op === "neq";
      const wanted = typeof value === "number" ? value : Number(value);
      if (!Number.isFinite(wanted)) return true;
      if (filter.op === "eq") return cell.value === wanted;
      if (filter.op === "neq") return cell.value !== wanted;
      if (filter.op === "lt") return cell.value < wanted;
      return cell.value > wanted;
    }
    case "select": {
      const id = cell?.type === "select" ? cell.value : null;
      return filter.op === "isNot" ? id !== value : id === value;
    }
    case "multiSelect":
      return cell?.type === "multiSelect" && cell.value.includes(String(value));
    case "person":
      return cell?.type === "personView" && cell.value === value;
    case "checkbox": {
      const checked = cell?.type === "checkbox" && cell.value;
      return checked === (value === true || value === "true");
    }
    case "decision":
      return cell?.type === "decisionView" && cell.status === value;
    case "date":
    case "createdTime":
    case "lastEditedTime": {
      const day = dayOf(cell);
      if (!day) return false;
      const wanted = String(value);
      if (filter.op === "before") return day < wanted;
      if (filter.op === "after") return day > wanted;
      return day === wanted;
    }
    default:
      return true;
  }
}

// Refuses filters and sorts that name a missing property or an operator the
// property's type doesn't take (saved views are cleaned when a property
// changes, so this only refuses requests made by hand).
export function checkQuery(schema: DatabaseSchema, filters: readonly DatabaseFilter[], sorts: readonly DatabaseSort[]): void {
  const byId = new Map(schema.properties.map((property) => [property.id, property]));
  for (const filter of filters) {
    const property = byId.get(filter.propertyId);
    if (!property) throw new AppError("BAD_REQUEST", "A filter names a property this database doesn't have.");
    if (!filterApplies(property.type, filter.op)) throw new AppError("BAD_REQUEST", `That filter doesn't apply to ${property.name}.`);
  }
  for (const sort of sorts) {
    if (!byId.has(sort.propertyId)) throw new AppError("BAD_REQUEST", "A sort names a property this database doesn't have.");
  }
}

export function filterRows(schema: DatabaseSchema, rows: readonly QueryRow[], filters: readonly DatabaseFilter[], context: QueryContext): QueryRow[] {
  if (!filters.length) return [...rows];
  const byId = new Map(schema.properties.map((property) => [property.id, property]));
  const active = filters
    .map((filter) => ({ filter, property: byId.get(filter.propertyId) }))
    .filter((entry): entry is { filter: DatabaseFilter; property: PropertyDef } => Boolean(entry.property))
    // An unfinished filter (no value yet) is left out rather than matching nothing.
    .filter(({ filter }) => VALUELESS_OPS.includes(filter.op) || operand(filter) !== undefined);
  return rows.filter((row) => active.every(({ filter, property }) => matches(property, filter, row, context)));
}

const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });

type SortKey = string | number | null;

function sortKey(property: PropertyDef, row: QueryRow): SortKey {
  if (property.type === "title") return row.title.trim() ? row.title : null;
  const cell = row.cells[property.id];
  if (!cell) return null;
  const optionIndex = (id: string) => {
    const index = property.options?.findIndex((option) => option.id === id) ?? -1;
    return index < 0 ? null : index;
  };
  switch (cell.type) {
    case "text":
    case "url":
      return cell.value;
    case "number":
      return cell.value;
    case "select":
      return optionIndex(cell.value);
    case "multiSelect":
      return cell.value.length ? optionIndex(cell.value[0]!) : null;
    case "personView":
      return cell.label;
    case "date":
      return `${cell.value}T${cell.time ?? "00:00"}`;
    case "checkbox":
      return cell.value ? 1 : 0;
    case "decisionView":
      return cell.question;
    case "time":
      return new Date(cell.value).getTime();
    default:
      return null;
  }
}

function compareKeys(a: SortKey, b: SortKey): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return collator.compare(String(a), String(b));
}

// Sorts in order of the list; without sorts, the rows' own order (FR-46).
export function sortRows(schema: DatabaseSchema, rows: readonly QueryRow[], sorts: readonly DatabaseSort[]): QueryRow[] {
  const byId = new Map(schema.properties.map((property) => [property.id, property]));
  const active = sorts
    .map((sort) => ({ sort, property: byId.get(sort.propertyId) }))
    .filter((entry): entry is { sort: DatabaseSort; property: PropertyDef } => Boolean(entry.property));
  const keyed = rows.map((row) => ({ row, keys: active.map(({ property }) => sortKey(property, row)) }));
  keyed.sort((left, right) => {
    for (let index = 0; index < active.length; index += 1) {
      const a = left.keys[index] ?? null;
      const b = right.keys[index] ?? null;
      if (a === null && b === null) continue;
      // Empty values last in either direction.
      if (a === null) return 1;
      if (b === null) return -1;
      const order = compareKeys(a, b);
      if (order !== 0) return active[index]!.sort.direction === "asc" ? order : -order;
    }
    return comparePositions(left.row.position, right.row.position) || comparePositions(left.row.id, right.row.id);
  });
  return keyed.map((entry) => entry.row);
}
