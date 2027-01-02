"use client";

import { useState } from "react";

import { TableFrame, tableClasses } from "@/components/ui/Canopy";
import { DataTable } from "@/components/ui/DataTable";
import { countsText } from "@/lib/imports/labels";
import { plural } from "@/lib/imports/paths";
import { TASK_FIELD_LABELS, TASK_FIELDS, type TaskField, type TaskMapping } from "@/lib/imports/task-fields";
import type { ColumnChoice, ColumnType, ImportPlan, ImportTable } from "@/lib/imports/types";

import { CHOICE, FIELD } from "./fields";

// What an import will create (H7 FRD, F8.2): the counts, what is left out and
// the first names. For a CSV, each column's property or task field.

const SHOWN_WARNINGS = 5;
const SHOWN_ITEMS = 8;
const TYPE_LABELS: Record<ColumnType, string> = { text: "Text", number: "Number", date: "Date", checkbox: "Checkbox", select: "Select" };

export function Warnings({ warnings, label }: { warnings: readonly string[]; label: string }) {
  const [all, setAll] = useState(false);
  if (!warnings.length) return null;
  const shown = all ? warnings : warnings.slice(0, SHOWN_WARNINGS);
  return <div className="rounded-sm border border-callout-line bg-callout px-4 py-3">
    <h3 className="m-0 text-sm font-semibold text-text-primary">{label}</h3>
    <ul className="m-0 mt-1.5 max-h-56 list-disc space-y-1 overflow-y-auto pl-5 text-xs leading-5 text-text-secondary">
      {shown.map((warning, index) => <li key={`${index}:${warning}`} className="wrap-anywhere">{warning}</li>)}
    </ul>
    {warnings.length > SHOWN_WARNINGS && !all ? <button type="button" onClick={() => setAll(true)} className="mt-1 min-h-9 text-xs font-medium text-brand-link pointer-coarse:min-h-11">Show {warnings.length - SHOWN_WARNINGS} more</button> : null}
  </div>;
}

export function ImportPreview({ plan }: { plan: ImportPlan }) {
  const items = plan.batches.flat();
  const tops = items.filter((item) => (item.type === "page" || item.type === "database") && !item.parentKey);
  const names = (tops.length ? tops : items).slice(0, SHOWN_ITEMS);
  const more = (tops.length ? tops : items).length - names.length;
  return <section aria-label="Preview" className="space-y-4">
    <p className="m-0 text-sm text-text-primary">This will create <strong className="font-semibold">{countsText(plan.expected)}</strong>. Nothing is added until you choose Import.</p>
    <Warnings warnings={plan.warnings} label="Before you import" />
    {names.length ? <div>
      <h3 className="m-0 text-sm font-semibold text-text-primary">{tops.length ? "At the top" : "First rows"}</h3>
      <div className="mt-2"><DataTable
        label={tops.length ? "At the top" : "First rows"}
        rows={names}
        rowKey={(item) => item.sourceKey}
        rowName={(item) => item.title || "Untitled"}
        columns={[
          { key: "name", header: "Name", cell: (item) => item.title || "Untitled" },
          { key: "type", header: "Becomes", width: "w-24", cell: (item) => item.type === "database" ? "Database" : item.type === "page" ? "Page" : item.type === "task" ? "Task" : "Row" },
        ]}
        // Nothing exists yet, so there is nothing to do to a row.
        details={false}
      /></div>
      {more > 0 ? <p className="m-0 mt-1.5 text-xs text-text-muted">And {more.toLocaleString("en-US")} more.</p> : null}
    </div> : null}
  </section>;
}

const sample = (table: ImportTable, column: number) => table.columns[column]?.values.find(Boolean)?.slice(0, 60) ?? "Empty";

// A column each: in or out, its name, its type; one of them is the title.
export function ColumnMapping({ table, choices, titleColumn, onChoices, onTitle }: {
  table: ImportTable;
  choices: ColumnChoice[];
  titleColumn: number;
  onChoices: (choices: ColumnChoice[]) => void;
  onTitle: (column: number) => void;
}) {
  const change = (index: number, next: Partial<ColumnChoice>) => onChoices(choices.map((choice, at) => (at === index ? { ...choice, ...next } : choice)));
  return <div className="overflow-hidden rounded-sm border border-border">
    <TableFrame label="Columns">
      <table className={`${tableClasses.table} min-w-[38rem]`}>
        <caption className="sr-only">How each column is kept</caption>
        <thead><tr>{["Title", "Include", "Property name", "Type", "Example"].map((heading) => <th key={heading} scope="col" className={tableClasses.th}>{heading}</th>)}</tr></thead>
        <tbody>
          {choices.map((choice, index) => {
            const original = table.columns[index]!.name;
            const title = index === titleColumn;
            return <tr key={index} className="border-t border-border">
              <td className="px-4 py-2"><label className="inline-flex min-h-9 min-w-9 items-center pointer-coarse:min-h-11 pointer-coarse:min-w-11"><input type="radio" name="import-title" className={CHOICE} checked={title} onChange={() => onTitle(index)} aria-label={`Use ${original} as the title`} /></label></td>
              <td className="px-4 py-2"><label className="inline-flex min-h-9 min-w-9 items-center pointer-coarse:min-h-11 pointer-coarse:min-w-11"><input type="checkbox" className={CHOICE} checked={title || choice.include} disabled={title} onChange={(event) => change(index, { include: event.target.checked })} aria-label={`Include ${original}`} /></label></td>
              <td className="px-4 py-2">{title ? <span className="text-text-secondary">Title</span> : <input type="text" value={choice.name} maxLength={60} disabled={!choice.include} onChange={(event) => change(index, { name: event.target.value })} aria-label={`Property name for ${original}`} className={`${FIELD} min-w-36`} />}</td>
              <td className="px-4 py-2">{title ? <span className="text-text-secondary">Title</span> : <select value={choice.type} disabled={!choice.include} onChange={(event) => change(index, { type: event.target.value as ColumnType })} aria-label={`Type for ${original}`} className={`${FIELD} min-w-32`}>
                {(Object.keys(TYPE_LABELS) as ColumnType[]).map((type) => <option key={type} value={type}>{TYPE_LABELS[type]}</option>)}
              </select>}</td>
              <td className="max-w-56 truncate px-4 py-2 text-xs text-text-muted">{sample(table, index)}</td>
            </tr>;
          })}
        </tbody>
      </table>
    </TableFrame>
  </div>;
}

// The column each task field is read from.
export function TaskColumns({ table, mapping, onChange }: { table: ImportTable; mapping: TaskMapping; onChange: (mapping: TaskMapping) => void }) {
  const set = (field: TaskField, value: string) => onChange({ ...mapping, [field]: value === "" ? null : Number(value) });
  return <div className="grid gap-4 sm:grid-cols-2">
    {TASK_FIELDS.map((field) => <label key={field} className="block min-w-0 text-sm font-semibold text-text-primary">
      {TASK_FIELD_LABELS[field].label} <span className="text-xs font-normal text-text-muted">{TASK_FIELD_LABELS[field].hint}</span>
      <select value={mapping[field] ?? ""} onChange={(event) => set(field, event.target.value)} aria-label={`Column for ${TASK_FIELD_LABELS[field].label}`} className={`mt-1.5 font-normal ${FIELD}`}>
        {field === "title" ? null : <option value="">Leave empty</option>}
        {table.columns.map((column, index) => <option key={index} value={index}>{column.name}</option>)}
      </select>
    </label>)}
    <p className="m-0 text-xs text-text-muted sm:col-span-2">{plural(table.rowCount, "row")}, one task each.</p>
  </div>;
}
