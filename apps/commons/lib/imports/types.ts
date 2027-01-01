import type { ImportItemInput, ImportKind, startImportInputSchema } from "@repo/validators/enterprise";
import type { z } from "zod";

// What the import parsers pass along (H7 TDD, Imports). Everything here runs
// on the person's device; the server validates each batch again.

// A text file from the upload, by its path inside it ("Notes/Plan.md").
export type UploadFile = { path: string; text: string };

export type Upload = {
  // What the import is called: the file's name, or "3 Markdown files".
  name: string;
  files: UploadFile[];
  // Images, attachments and other files that stay behind, by path.
  others: string[];
};

export type ImportPage = { key: string; parentKey?: string; title: string; markdown: string };

export type ImportColumn = { name: string; values: string[] };
// A CSV with a header: every row has one value per column.
export type ImportTable = { columns: ImportColumn[]; rowCount: number };

export type ImportDatabaseRow = { key: string; title: string; values: string[]; markdown?: string };
export type ImportDatabase = {
  key: string;
  parentKey?: string;
  title: string;
  // The columns beside the title, each with how its values are kept.
  columns: ColumnChoice[];
  rows: ImportDatabaseRow[];
};

export type ColumnType = "text" | "number" | "date" | "checkbox" | "select";
export type ColumnChoice = { name: string; type: ColumnType; include: boolean };

export type ParsedImport = { pages: ImportPage[]; databases: ImportDatabase[]; warnings: string[] };

export type ImportCounts = z.infer<typeof startImportInputSchema>["expected"];

// What the preview shows and Import sends, in order: parents before their
// children, databases before their rows.
export type ImportPlan = {
  kind: ImportKind;
  name: string;
  expected: ImportCounts;
  warnings: string[];
  batches: ImportItemInput[][];
};

// A file that can't be imported, with the reason as a sentence.
export class ImportProblem extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportProblem";
  }
}
