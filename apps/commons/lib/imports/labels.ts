import type { ImportKind, ImportStatus } from "@repo/validators/enterprise";

import { plural } from "./paths";
import type { ImportCounts } from "./types";

// Imports in words (H7 FRD, FR-53, FR-54), shared by the page, the feed's
// "via" and the notifications.

export const IMPORT_SOURCE: Record<ImportKind, string> = { MARKDOWN: "Markdown", CSV_DATABASE: "CSV", CSV_TASKS: "CSV", NOTION: "Notion" };
export const IMPORT_STATUS_LABELS: Record<ImportStatus, string> = { RUNNING: "In progress", COMPLETED: "Imported", CANCELLED: "Stopped", UNDONE: "Undone" };

// "640 pages and 2 databases"; rows are named only beside a database.
export function countsText(counts: ImportCounts): string {
  const parts = [
    counts.pages ? plural(counts.pages, "page") : null,
    counts.databases ? `${plural(counts.databases, "database")}${counts.rows ? ` with ${plural(counts.rows, "row")}` : ""}` : null,
    counts.tasks ? plural(counts.tasks, "task") : null,
  ].filter((part): part is string => part !== null);
  if (!parts.length) return "nothing";
  return parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

export const totalOf = (counts: ImportCounts) => counts.pages + counts.databases + counts.rows + counts.tasks;

// "Creating 214 of 640 pages…", naming what is being made now.
export function progressText(created: ImportCounts, expected: ImportCounts): string {
  const steps = [["pages", "page"], ["databases", "database"], ["rows", "row"], ["tasks", "task"]] as const;
  const [key, one] = steps.find(([name]) => created[name] < expected[name]) ?? steps.findLast(([name]) => expected[name] > 0) ?? steps[0];
  return `Creating ${created[key].toLocaleString("en-US")} of ${plural(expected[key], one)}…`;
}

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const dayAndYear = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
export function importDay(value: Date | string, now = new Date()): string {
  const date = new Date(value);
  return (date.getFullYear() === now.getFullYear() ? day : dayAndYear).format(date);
}

export const importedFromText = (kind: ImportKind, by: string, at: Date | string) => `Imported from ${IMPORT_SOURCE[kind]} by ${by} on ${importDay(at)}`;
