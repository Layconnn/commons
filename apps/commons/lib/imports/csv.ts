import { DATABASE_LIMITS } from "@repo/validators/database";

import { IMPORT_CSV_MAX_COLUMNS, IMPORT_CSV_MAX_ROWS, IMPORT_SELECT_MAX_VALUES } from "../enterprise/limits";
import { plural } from "./paths";
import { ImportProblem, type ColumnChoice, type ColumnType, type ImportTable } from "./types";

// Reading a CSV and deciding what each column holds (H7 FRD, FR-51):
// RFC 4180, with a header row; types are guessed from every value and the
// person can change them in the preview.

// What a database holds beside its title (knowledge FR-45).
export const DATABASE_COLUMNS_MAX = DATABASE_LIMITS.properties - 1;
export const CELL_TEXT_MAX = DATABASE_LIMITS.text;
export const COLUMN_NAME_MAX = 60;

// Commas, or semicolons and tabs when the header uses only those (exports
// from spreadsheets in many locales).
function delimiterOf(text: string): string {
  const header = /^(?:"(?:[^"]|"")*"|[^"\r\n])*/.exec(text)?.[0].replace(/"(?:[^"]|"")*"/g, "") ?? "";
  if (header.includes(",")) return ",";
  return header.includes(";") ? ";" : header.includes("\t") ? "\t" : ",";
}

export function parseRows(source: string): string[][] {
  const text = source.replace(/^\uFEFF/, "");
  const delimiter = delimiterOf(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let index = 0;
  const endField = () => { row.push(field); field = ""; };
  const endRow = () => { endField(); rows.push(row); row = []; };
  while (index < text.length) {
    const char = text[index]!;
    if (quoted) {
      if (char === "\"" && text[index + 1] === "\"") { field += "\""; index += 2; continue; }
      if (char === "\"") quoted = false;
      else field += char;
    } else if (char === "\"" && field === "") quoted = true;
    else if (char === delimiter) endField();
    else if (char === "\n" || char === "\r") {
      endRow();
      if (char === "\r" && text[index + 1] === "\n") index += 1;
    } else field += char;
    index += 1;
  }
  if (quoted) throw new ImportProblem("This CSV has a quote that never closes. Check the file and try again.");
  if (field || row.length) endRow();
  return rows;
}

// Commons and other tools put an apostrophe before a value a spreadsheet
// would run as a formula; it isn't part of the value.
const cleanCell = (value: string) => value.replace(/^'(?=[=+\-@\t\r])/, "").replace(/\r\n?/g, "\n").trim();

export function parseCsv(text: string, options: { maxColumns?: number } = {}): ImportTable {
  const rows = parseRows(text).map((row) => row.map(cleanCell)).filter((row) => row.some(Boolean));
  const header = rows[0];
  if (!header) throw new ImportProblem("This CSV is empty.");
  const width = rows.reduce((most, row) => Math.max(most, row.length), 0);
  if (width > (options.maxColumns ?? IMPORT_CSV_MAX_COLUMNS)) {
    throw new ImportProblem(`This CSV has ${plural(width, "column")}. An import takes up to ${IMPORT_CSV_MAX_COLUMNS}.`);
  }
  const body = rows.slice(1);
  if (body.length > IMPORT_CSV_MAX_ROWS) {
    throw new ImportProblem(`This CSV has ${plural(body.length, "row")}. An import takes up to ${IMPORT_CSV_MAX_ROWS.toLocaleString("en-US")}.`);
  }
  return {
    rowCount: body.length,
    columns: Array.from({ length: width }, (_, column) => ({
      name: (header[column] || `Column ${column + 1}`).replace(/\s+/g, " ").slice(0, COLUMN_NAME_MAX).trim(),
      values: body.map((row) => row[column] ?? ""),
    })),
  };
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const monthOf = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
const MONTH_NAME = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?`;
const TIME = String.raw`(?:[T,\s]+(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*([ap]m)?\s*(?:Z|[+-]\d{2}:?\d{2}|\([^)]*\))?)?`;
const ISO = new RegExp(`^(\\d{4})[-/](\\d{1,2})[-/](\\d{1,2})${TIME}$`, "i");
const MONTH_FIRST = new RegExp(`^${MONTH_NAME}\\s+(\\d{1,2}),?\\s+(\\d{4})${TIME}$`, "i");
const DAY_FIRST = new RegExp(`^(\\d{1,2})\\s+${MONTH_NAME},?\\s+(\\d{4})${TIME}$`, "i");
const SLASHES = new RegExp(`^(\\d{1,2})[/.](\\d{1,2})[/.](\\d{4})${TIME}$`, "i");

const two = (value: number) => String(value).padStart(2, "0");

function dayText(year: number, month: number, day: number, time: (string | undefined)[]): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < 1000 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  const iso = `${String(year).padStart(4, "0")}-${two(month)}-${two(day)}`;
  if (time[0] === undefined) return iso;
  const hour = (Number(time[0]) % (time[2] ? 12 : 24)) + (time[2]?.toLowerCase() === "pm" ? 12 : 0);
  return Number(time[1]) < 60 ? `${iso} ${two(hour)}:${time[1]}` : iso;
}

// "2027-01-03" or "2027-01-03 17:00", or null when it isn't a day. Days
// written 3/4/2027 are read month first unless dayFirst.
export function parseDay(value: string, dayFirst = false): string | null {
  const text = value.trim();
  let match = ISO.exec(text);
  if (match) return dayText(Number(match[1]), Number(match[2]), Number(match[3]), match.slice(4));
  // A range ("January 3, 2027 → January 5, 2027") keeps its first day.
  const first = text.split("→")[0]!.trim();
  if (first !== text) return parseDay(first, dayFirst);
  match = MONTH_FIRST.exec(text);
  if (match) return dayText(Number(match[3]), monthOf(match[1]!), Number(match[2]), match.slice(4));
  match = DAY_FIRST.exec(text);
  if (match) return dayText(Number(match[3]), monthOf(match[2]!), Number(match[1]), match.slice(4));
  match = SLASHES.exec(text);
  if (match) return dayText(Number(match[3]), Number(match[dayFirst ? 2 : 1]), Number(match[dayFirst ? 1 : 2]), match.slice(4));
  return null;
}

// How a column writes 3/4/2027: day first when a first number is over 12.
export function readsDayFirst(values: readonly string[]): boolean {
  return values.some((value) => Number(SLASHES.exec(value.trim())?.[1] ?? 0) > 12);
}

const unclearDays = (values: readonly string[]) => {
  const pairs = values.map((value) => SLASHES.exec(value.trim())).filter((match) => match !== null);
  return pairs.length > 0 && pairs.every((match) => Number(match[1]) <= 12 && Number(match[2]) <= 12);
};

// A leading zero ("007") is a code, not a number.
const NUMBER = /^[+-]?(?:(?:0|[1-9]\d{0,14}|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d+)?|\.\d+)$/;
export const parseNumber = (value: string): number | null => (NUMBER.test(value.trim()) ? Number(value.replace(/,/g, "")) : null);

const YES = new Set(["yes", "true", "checked", "☑", "✓", "x"]);
const NO = new Set(["no", "false", "unchecked", "☐", ""]);
export const parseCheckbox = (value: string): boolean | null => {
  const text = value.trim().toLowerCase();
  return YES.has(text) ? true : NO.has(text) ? false : null;
};

// The values a select column would offer, most used first.
export function selectOptions(values: readonly string[]): string[] {
  const counts = new Map<string, { label: string; count: number }>();
  for (const value of values) {
    const label = value.replace(/\s+/g, " ").trim();
    if (!label || label.length > DATABASE_LIMITS.optionLabel) continue;
    const entry = counts.get(label.toLowerCase());
    if (entry) entry.count += 1;
    else counts.set(label.toLowerCase(), { label, count: 1 });
  }
  return [...counts.values()].sort((a, b) => b.count - a.count).map((entry) => entry.label).slice(0, IMPORT_SELECT_MAX_VALUES);
}

export function inferType(values: readonly string[]): ColumnType {
  const filled = values.filter(Boolean);
  if (!filled.length) return "text";
  if (filled.every((value) => parseNumber(value) !== null)) return "number";
  if (filled.every((value) => parseDay(value, readsDayFirst(filled)) !== null) && !unclearDays(filled)) return "date";
  if (filled.every((value) => ["yes", "no", "true", "false"].includes(value.toLowerCase()))) return "checkbox";
  // Words that repeat are choices; words that don't are text.
  const distinct = new Set(filled.map((value) => value.toLowerCase()));
  const short = filled.every((value) => value.length <= DATABASE_LIMITS.optionLabel && !value.includes("\n"));
  if (short && distinct.size <= IMPORT_SELECT_MAX_VALUES && distinct.size * 2 <= filled.length) return "select";
  return "text";
}

// The first guess for every column: all of them, up to what a database holds.
export function chooseColumns(table: ImportTable, titleColumn = 0): ColumnChoice[] {
  let included = 0;
  return table.columns.map((column, index) => {
    const include = index === titleColumn || included < DATABASE_COLUMNS_MAX;
    if (include && index !== titleColumn) included += 1;
    return { name: column.name, type: inferType(column.values), include };
  });
}

export type Cell = string | number | boolean | null;

// A column's values as cells of its type; lost counts those that don't fit.
export function columnCells(values: readonly string[], type: ColumnType): { cells: Cell[]; lost: number; options?: string[]; time?: boolean } {
  let lost = 0;
  const each = (read: (value: string) => Cell) => values.map((value) => {
    if (!value) return type === "checkbox" ? false : null;
    const cell = read(value);
    if (cell === null) lost += 1;
    return cell;
  });
  switch (type) {
    case "number": return { cells: each(parseNumber), lost };
    case "checkbox": return { cells: each(parseCheckbox), lost };
    case "date": {
      const dayFirst = readsDayFirst(values);
      const cells = each((value) => parseDay(value, dayFirst));
      return { cells, lost, time: cells.some((cell) => typeof cell === "string" && cell.includes(" ")) };
    }
    case "select": {
      const options = selectOptions(values);
      const byLabel = new Map(options.map((option) => [option.toLowerCase(), option]));
      const cells = each((value) => byLabel.get(value.replace(/\s+/g, " ").trim().toLowerCase()) ?? null);
      return { cells, lost, options };
    }
    default: {
      const cells = each((value) => {
        if (value.length <= CELL_TEXT_MAX) return value;
        return `${value.slice(0, CELL_TEXT_MAX - 1)}…`;
      });
      return { cells, lost: values.filter((value) => value.length > CELL_TEXT_MAX).length };
    }
  }
}
