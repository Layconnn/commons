import type { ImportItemInput, ImportKind } from "@repo/validators/enterprise";

import { IMPORT_BATCH_MAX_BYTES, IMPORT_BATCH_MAX_ITEMS } from "../enterprise/limits";
import { columnCells, DATABASE_COLUMNS_MAX } from "./csv";
import { cutTitle } from "./markdown-text";
import { plural, withoutExtension } from "./paths";
import { decisionNumberFromText, statusFromText, TASK_FIELDS, type TaskMapping } from "./task-fields";
import type { ColumnChoice, ImportDatabase, ImportPlan, ImportTable, ParsedImport } from "./types";

// From parsed files to what Import sends (H7 TDD, Imports; FRD FR-53): the
// counts and warnings the preview shows, and batches of up to 50 items and
// 900 KB. The same files always give the same batches, so an import can
// resume from its last one.

const ROWS_PER_DATABASE = 1_000;
// Room for the request around the items.
const BATCH_BYTES = IMPORT_BATCH_MAX_BYTES - 4 * 1024;

export const jsonBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;

function inBatches(items: ImportItemInput[]): ImportItemInput[][] {
  const batches: ImportItemInput[][] = [];
  let batch: ImportItemInput[] = [];
  let bytes = 2;
  for (const item of items) {
    const size = jsonBytes(item) + 1;
    if (batch.length && (batch.length >= IMPORT_BATCH_MAX_ITEMS || bytes + size > BATCH_BYTES)) {
      batches.push(batch);
      batch = [];
      bytes = 2;
    }
    batch.push(item);
    bytes += size;
  }
  if (batch.length) batches.push(batch);
  return batches;
}

function planOf(kind: ImportKind, name: string, items: ImportItemInput[], warnings: string[]): ImportPlan {
  const count = (type: ImportItemInput["type"]) => items.filter((item) => item.type === type).length;
  return {
    kind,
    name: name.slice(0, 300),
    expected: { pages: count("page"), databases: count("database"), rows: count("row"), tasks: count("task") },
    warnings,
    batches: inBatches(items),
  };
}

function databaseItems(database: ImportDatabase): ImportItemInput[] {
  const included = database.columns.map((column, index) => ({ column, index })).filter(({ column }) => column.include);
  const cells = included.map(({ column, index }) => ({ key: `c${index + 1}`, column, ...columnCells(database.rows.map((row) => row.values[index] ?? ""), column.type) }));
  return [
    {
      type: "database", sourceKey: database.key, ...(database.parentKey ? { parentKey: database.parentKey } : {}), title: database.title,
      properties: cells.map(({ key, column, options, time }) => ({ key, name: column.name, type: column.type, ...(options?.length ? { options } : {}), ...(time ? { time } : {}) })),
    },
    ...database.rows.map((row, at): ImportItemInput => ({
      type: "row", sourceKey: row.key, databaseKey: database.key, title: row.title,
      // Empty cells aren't sent.
      cells: Object.fromEntries(cells.flatMap(({ key, cells: values }) => (values[at] === null || values[at] === undefined ? [] : [[key, values[at]]]))),
      ...(row.markdown ? { markdown: row.markdown } : {}),
    })),
  ];
}

// Markdown and Notion: pages level by level, then each database and its rows.
export function planFiles(kind: "MARKDOWN" | "NOTION", name: string, parsed: ParsedImport): ImportPlan {
  const pages = parsed.pages.map((page): ImportItemInput => ({
    type: "page", sourceKey: page.key, ...(page.parentKey ? { parentKey: page.parentKey } : {}), title: page.title, markdown: page.markdown, importedFrom: name.slice(0, 200),
  }));
  return planOf(kind, name, [...pages, ...parsed.databases.flatMap(databaseItems)], parsed.warnings);
}

const lostWarning = (lost: number, column: string) => `${plural(lost, "value")} in “${column}” ${lost === 1 ? "doesn’t" : "don’t"} fit and will be shortened or left empty.`;

// A CSV into a new database (FR-51): the title column and the included others.
export function planDatabase(name: string, table: ImportTable, choices: ColumnChoice[], titleColumn: number): ImportPlan {
  const title = cutTitle(withoutExtension(name) || "Imported data");
  const warnings: string[] = [];
  const columns = choices.map((choice, index) => ({ ...choice, name: choice.name.trim() || `Column ${index + 1}`, include: choice.include && index !== titleColumn }));
  columns.forEach((column, index) => {
    const lost = column.include ? columnCells(table.columns[index]!.values, column.type).lost : 0;
    if (lost) warnings.push(lostWarning(lost, column.name));
  });
  const left = choices.filter((choice, index) => !choice.include && index !== titleColumn).length;
  if (left) warnings.push(`${plural(left, "column")} won’t be imported.`);
  const rows = Array.from({ length: table.rowCount }, (_, index) => ({
    key: `row:${index + 1}`,
    title: cutTitle((table.columns[titleColumn]?.values[index] ?? "").replace(/\s+/g, " ")),
    values: table.columns.map((column) => column.values[index]!),
  }));
  const parts = Math.max(1, Math.ceil(rows.length / ROWS_PER_DATABASE));
  if (parts > 1) warnings.push(`A database holds up to 1,000 rows, so ${plural(rows.length, "row")} become ${parts} databases.`);
  const items = Array.from({ length: parts }, (_, part) => databaseItems({
    key: part ? `database#${part + 1}` : "database",
    title: parts > 1 ? cutTitle(`${title} (${part + 1} of ${parts})`) : title,
    columns,
    rows: rows.slice(part * ROWS_PER_DATABASE, (part + 1) * ROWS_PER_DATABASE),
  })).flat();
  return planOf("CSV_DATABASE", name, items, warnings);
}

// Why a mapping can't be imported yet, or null.
export function databaseProblem(choices: ColumnChoice[], titleColumn: number): string | null {
  const others = choices.filter((choice, index) => choice.include && index !== titleColumn).length;
  return others > DATABASE_COLUMNS_MAX ? `A database holds ${DATABASE_COLUMNS_MAX} properties beside its title. Leave out ${plural(others - DATABASE_COLUMNS_MAX, "column")}.` : null;
}

const DESCRIPTION_MAX = 20_000;

// A CSV into tasks (FR-51). People, teams and decisions are matched by the
// server, which knows who is a member.
export function planTasks(name: string, table: ImportTable, mapping: TaskMapping): ImportPlan {
  const warnings: string[] = [];
  const column = (field: keyof TaskMapping) => (mapping[field] === null ? null : table.columns[mapping[field]] ?? null);
  const source = Object.fromEntries(TASK_FIELDS.map((field) => [field, column(field)])) as Record<keyof TaskMapping, ReturnType<typeof column>>;
  const days = source.due ? columnCells(source.due.values, "date") : null;
  if (source.due && days?.lost) warnings.push(`${plural(days.lost, "due date")} can’t be read and will be empty.`);
  const unknown = (source.status?.values ?? []).filter((value) => value && !statusFromText(value)).length;
  if (unknown) warnings.push(`${plural(unknown, "status", "statuses")} ${unknown === 1 ? "doesn’t" : "don’t"} match a task status and will be Todo.`);
  const untitled = Array.from({ length: table.rowCount }, (_, index) => source.title?.values[index]).filter((value) => !value).length;
  if (untitled) warnings.push(`${plural(untitled, "row")} ${untitled === 1 ? "has" : "have"} no title and will be called “Untitled”.`);

  const at = (field: keyof TaskMapping, index: number, max: number) => source[field]?.values[index]?.slice(0, max).trim() || undefined;
  const items = Array.from({ length: table.rowCount }, (_, index): ImportItemInput => {
    const day = days?.cells[index];
    const number = decisionNumberFromText(at("decision", index, 40) ?? "");
    const fields = {
      description: at("description", index, DESCRIPTION_MAX),
      status: at("status", index, 40),
      assignee: at("assignee", index, 320),
      due: typeof day === "string" ? day.slice(0, 10) : undefined,
      team: at("team", index, 31),
      decisionNumber: number ?? undefined,
    };
    return {
      type: "task", sourceKey: `row:${index + 1}`, title: cutTitle((source.title?.values[index] ?? "").replace(/\s+/g, " ").trim()) || "Untitled",
      ...Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)),
    };
  });
  return planOf("CSV_TASKS", name, items, warnings);
}
