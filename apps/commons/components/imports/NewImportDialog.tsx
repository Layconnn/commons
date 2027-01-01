"use client";

import { FileUp } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";

import type { ImportJobView, ImportKind } from "@repo/validators/enterprise";
import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { importError, useImportActions } from "@/hooks/useImports";
import { IMPORT_MAX_BYTES } from "@/lib/enterprise/limits";
import { chooseColumns, parseCsv } from "@/lib/imports/csv";
import { totalOf } from "@/lib/imports/labels";
import { isCsv } from "@/lib/imports/paths";
import { databaseProblem, planDatabase, planFiles, planTasks } from "@/lib/imports/plan";
import { readUpload } from "@/lib/imports/read-upload";
import { guessTaskMapping, type TaskMapping } from "@/lib/imports/task-fields";
import { parseFiles } from "@/lib/imports/tree";
import { ImportProblem, type ColumnChoice, type ImportPlan, type ImportTable, type ParsedImport } from "@/lib/imports/types";

import { DestinationField, type Destination } from "./DestinationField";
import { CHOICE } from "./fields";
import { ColumnMapping, ImportPreview, TaskColumns } from "./ImportPreview";

// A new import (H7 FRD, F8.1 to F8.3): what it is, the files, and a preview.
// The files are read on this device; nothing is written until Import.

type Source = "MARKDOWN" | "CSV" | "NOTION";
export const SOURCES: Record<Source, { label: string; hint: string; accept: string; multiple: boolean }> = {
  MARKDOWN: { label: "Markdown", hint: "One or more .md files, or a .zip of folders. Folders become parent pages.", accept: ".md,.markdown,.zip", multiple: true },
  CSV: { label: "CSV", hint: "A .csv file with a header row, into a new database or into tasks.", accept: ".csv,text/csv", multiple: false },
  NOTION: { label: "Notion", hint: "The .zip from Notion’s Export, with “Markdown & CSV” chosen.", accept: ".zip", multiple: false },
};
const MEGABYTE = 1024 * 1024;

type Read = { name: string } & ({ source: "MARKDOWN" | "NOTION"; parsed: ParsedImport } | { source: "CSV"; table: ImportTable });

// Reading and its problems, shared with resuming from the file.
export async function readFiles(source: Source, files: readonly File[]): Promise<Read> {
  const upload = await readUpload(files);
  if (source !== "CSV") return { name: upload.name, source, parsed: parseFiles(upload, source) };
  const csv = upload.files.find((file) => isCsv(file.path));
  if (!csv) throw new ImportProblem("Choose a .csv file.");
  const table = parseCsv(csv.text);
  if (!table.rowCount) throw new ImportProblem("This CSV has a header but no rows.");
  return { name: upload.name, source, table };
}
export const readProblem = (error: unknown) => (error instanceof ImportProblem ? error.message : "These files could not be read. Please try again.");

export function NewImportDialog({ workspaceId, onStarted, onClose }: { workspaceId: string; onStarted: (job: ImportJobView, plan: ImportPlan) => void; onClose: () => void }) {
  const ids = { source: useId(), into: useId(), files: useId(), problem: useId() };
  const input = useRef<HTMLInputElement>(null);
  const { start } = useImportActions(workspaceId);
  const [source, setSource] = useState<Source>("MARKDOWN");
  const [reading, setReading] = useState(false);
  const [over, setOver] = useState(false);
  const [read, setRead] = useState<Read | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [destination, setDestination] = useState<Destination>(null);
  const [into, setInto] = useState<"database" | "tasks">("database");
  const [titleColumn, setTitleColumn] = useState(0);
  const [choices, setChoices] = useState<ColumnChoice[]>([]);
  const [mapping, setMapping] = useState<TaskMapping | null>(null);

  const reset = () => { setRead(null); setProblem(null); start.reset(); };
  const open = async (files: readonly File[]) => {
    if (!files.length || reading) return;
    reset();
    setReading(true);
    // Lets "Reading…" show before a large file takes the thread.
    await new Promise((resolve) => setTimeout(resolve, 20));
    try {
      const next = await readFiles(source, files);
      if (next.source === "CSV") {
        setTitleColumn(0);
        setChoices(chooseColumns(next.table));
        setMapping(guessTaskMapping(next.table));
      }
      setRead(next);
    } catch (error) {
      setProblem(readProblem(error));
    } finally {
      setReading(false);
    }
  };

  const plan = useMemo<ImportPlan | null>(() => {
    if (!read) return null;
    if (read.source !== "CSV") return planFiles(read.source, read.name, read.parsed);
    return into === "tasks" ? (mapping ? planTasks(read.name, read.table, mapping) : null) : planDatabase(read.name, read.table, choices, titleColumn);
  }, [read, into, mapping, choices, titleColumn]);
  const tooMany = read?.source === "CSV" && into === "database" ? databaseProblem(choices, titleColumn) : null;
  const failure = importError(start.error, "The import could not start. Please try again.");
  const shown = problem ?? tooMany ?? failure;
  const busy = start.isPending;
  const toPages = plan !== null && plan.kind !== "CSV_TASKS";

  const begin = () => {
    if (!plan || busy || tooMany || !totalOf(plan.expected)) return;
    const kind: ImportKind = plan.kind;
    start.mutate({ workspaceId, kind, name: plan.name, expected: plan.expected, ...(toPages && destination ? { parentPageId: destination.id } : {}) }, { onSuccess: (job) => onStarted(job, plan) });
  };

  return <Modal title="New import" size="wide" description="Commons reads your files on this device and shows what it will create first." onClose={onClose} busy={busy}>
    <div className="space-y-6">
      <fieldset className="m-0 min-w-0 border-0 p-0">
        <legend className="p-0 text-sm font-semibold text-text-primary">What are you importing?</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          {(Object.keys(SOURCES) as Source[]).map((key) => <label key={key} className={`flex cursor-pointer items-start gap-2.5 rounded-sm border px-3.5 py-3 ${source === key ? "border-brand-link bg-surface-active" : "border-control-border hover:bg-surface-hover"}`}>
            <input type="radio" name={ids.source} className={`${CHOICE} mt-0.5`} checked={source === key} disabled={reading || busy} aria-label={SOURCES[key].label} onChange={() => { setSource(key); reset(); }} />
            <span className="min-w-0 text-sm font-semibold">{SOURCES[key].label}<span className="mt-0.5 block text-xs font-normal leading-5 text-text-secondary">{SOURCES[key].hint}</span></span>
          </label>)}
        </div>
      </fieldset>

      <div
        onDragOver={(event) => { event.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => { event.preventDefault(); setOver(false); void open(Array.from(event.dataTransfer.files)); }}
        className={`flex flex-col items-center gap-2 rounded-sm border border-dashed px-5 py-7 text-center ${over ? "border-brand-link bg-surface-active" : "border-control-border"}`}
      >
        <input ref={input} id={ids.files} type="file" className="sr-only" tabIndex={-1} aria-label="Files to import" accept={SOURCES[source].accept} multiple={SOURCES[source].multiple} disabled={reading || busy}
          onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ""; void open(files); }} />
        <Button icon={<FileUp size={16} aria-hidden="true" />} disabled={reading || busy} aria-describedby={shown ? ids.problem : undefined} onClick={() => input.current?.click()}>{read ? "Choose another file" : SOURCES[source].multiple ? "Choose files" : "Choose a file"}</Button>
        <p role="status" className="m-0 text-xs text-text-muted wrap-anywhere">{reading ? "Reading your files…" : read ? read.name : `Or drop ${SOURCES[source].multiple ? "them" : "it"} here. Up to ${IMPORT_MAX_BYTES / MEGABYTE} MB.`}</p>
      </div>

      {read?.source === "CSV" ? <>
        <fieldset className="m-0 min-w-0 border-0 p-0">
          <legend className="p-0 text-sm font-semibold text-text-primary">Bring the rows in as</legend>
          <div className="mt-1 flex flex-wrap gap-x-6">
            {([["database", "Into a new database"], ["tasks", "Into tasks"]] as const).map(([value, label]) => <label key={value} className="inline-flex min-h-10 cursor-pointer items-center gap-2.5 text-sm pointer-coarse:min-h-11"><input type="radio" name={ids.into} className={CHOICE} checked={into === value} onChange={() => { setInto(value); start.reset(); }} /> {label}</label>)}
          </div>
        </fieldset>
        {into === "database" ? <ColumnMapping table={read.table} choices={choices} titleColumn={titleColumn} onChoices={setChoices} onTitle={setTitleColumn} />
          : mapping ? <TaskColumns table={read.table} mapping={mapping} onChange={setMapping} /> : null}
      </> : null}

      {toPages ? <DestinationField workspaceId={workspaceId} value={destination} onChange={(next) => { setDestination(next); start.reset(); }} /> : null}
      {plan ? <ImportPreview plan={plan} /> : null}
      {shown ? <p id={ids.problem} role="alert" className="m-0 text-sm text-danger">{shown}</p> : null}

      <div className="flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="primary" onClick={begin} disabled={!plan || busy || Boolean(tooMany) || !totalOf(plan.expected)}>{busy ? "Starting…" : "Import"}</Button>
      </div>
    </div>
  </Modal>;
}
