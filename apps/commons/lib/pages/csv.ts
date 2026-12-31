import type { DatabaseCell, PropertyDef } from "@repo/validators/database";

import { cellText, DECISION_STATUS_LABELS, optionOf } from "./database/values";

// A database as CSV (knowledge FRD, FR-74; TDD, row 12): "Export as CSV" from
// a database's menu and each database in an account export. RFC 4180: comma
// separated, CRLF line ends, fields quoted when they hold a comma, quote or
// line break. A cell that starts like a spreadsheet formula (=, +, -, @, tab,
// carriage return) is prefixed with an apostrophe so opening the file never
// runs it (CSV injection). Values are written to be read back: dates as ISO
// days, times as ISO instants, numbers as plain numbers, checkboxes as
// true/false.

export type CsvRow = { title: string; cells: Record<string, DatabaseCell | null> };

const FORMULA_START = /^[=+\-@\t\r]/;

export function csvField(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(rows: readonly (readonly string[])[]): string {
  return rows.map((row) => row.map(csvField).join(",")).join("\r\n") + "\r\n";
}

// One cell as text meant to be read back by a spreadsheet.
export function csvCell(property: PropertyDef, cell: DatabaseCell | null | undefined): string {
  if (!cell) return "";
  switch (cell.type) {
    case "number":
      return String(cell.value);
    case "date":
      return cell.time ? `${cell.value} ${cell.time}` : cell.value;
    case "checkbox":
      return cell.value ? "true" : "false";
    case "time":
      return new Date(cell.value).toISOString();
    case "multiSelect":
      return cell.value.map((id) => optionOf(property, id)?.label).filter(Boolean).join("; ");
    case "decisionView":
      return cell.question ? `${cell.question}${cell.status ? ` (${DECISION_STATUS_LABELS[cell.status]})` : ""}` : "";
    default:
      return cellText(property, cell);
  }
}

// The header is the property names in schema order (the title first, as in
// the table); each row follows it.
export function databaseCsv(properties: readonly PropertyDef[], rows: readonly CsvRow[]): string {
  const ordered = [...properties.filter((property) => property.type === "title"), ...properties.filter((property) => property.type !== "title")];
  const header = ordered.map((property) => property.name);
  const lines = rows.map((row) => ordered.map((property) => (property.type === "title" ? row.title : csvCell(property, row.cells[property.id]))));
  return toCsv([header, ...lines]);
}
