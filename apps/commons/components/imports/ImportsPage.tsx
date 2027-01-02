"use client";

import { ArrowUpRight, FileDown, Plus, StickyNote, Undo2 } from "lucide-react";
import { useState } from "react";

import type { ImportJobView, ImportStatus } from "@repo/validators/enterprise";
import { Modal } from "@/components/common/Modal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { ConfirmDialog } from "@/components/integrations/webhooks/ConfirmDialog";
import { Button, ButtonLink } from "@/components/ui/Button";
import { StatusPill, type StatusTone } from "@/components/ui/Canopy";
import { DataTable, RowTitle } from "@/components/ui/DataTable";
import { importError, useImportActions, useImportRun, useImports } from "@/hooks/useImports";
import { useViewerId } from "@/hooks/useTask";
import { IMPORT_UNDO_DAYS } from "@/lib/enterprise/limits";
import { countsText, IMPORT_SOURCE, IMPORT_STATUS_LABELS, importDay } from "@/lib/imports/labels";

import { ImportProgress } from "./ImportProgress";
import { NewImportDialog } from "./NewImportDialog";

// Organization, Imports (H7 FRD, F8; FR-49 to FR-55): bring in Markdown, CSV
// or a Notion export, go on with an unfinished one, and look back. Live:
// import.changed refetches the list, so progress and undo show in every tab.

const TONES: Record<ImportStatus, StatusTone> = { RUNNING: "proposal", COMPLETED: "decided", CANCELLED: "attention", UNDONE: "neutral" };

const openHref = (job: ImportJobView) => (job.kind === "CSV_TASKS" ? `/workspace/${job.workspaceId}/tasks` : `/workspace/${job.workspaceId}/pages${job.parentPageId ? `/${job.parentPageId}` : ""}`);

const notesLabel = (job: ImportJobView) => job.warnings.length === 1 ? "1 note" : `${job.warnings.length} notes`;

export function ImportsPage({ workspaceId }: { workspaceId: string }) {
  const imports = useImports(workspaceId);
  const viewerId = useViewerId();
  const actions = useImportActions(workspaceId);
  const { run, ...runner } = useImportRun(workspaceId);
  const [adding, setAdding] = useState(false);
  const [undoing, setUndoing] = useState<ImportJobView | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const jobs = imports.data;
  const noted = jobs?.find((job) => job.id === reading);
  const mine = jobs?.find((job) => job.status === "RUNNING" && job.createdBy.id === viewerId) ?? null;
  const past = jobs?.filter((job) => job !== mine) ?? [];
  const finished = run?.state === "done" ? jobs?.find((job) => job.id === run.jobId && job.status === "COMPLETED") ?? null : null;
  const add = <Button variant="primary" icon={<Plus size={15} aria-hidden="true" />} disabled={Boolean(mine)} onClick={() => setAdding(true)}>New import</Button>;
  const askUndo = (job: ImportJobView) => { actions.undo.reset(); setUndoing(job); };

  return <section aria-labelledby="imports-title">
    {imports.isLoading ? <LoadingState label="Loading imports…" /> : null}
    {imports.error && !jobs ? <ErrorState title="Could not load imports" description="Please try again in a moment." onRetry={() => void imports.refetch()} retrying={imports.isFetching} /> : null}
    {jobs ? <div className="space-y-5">
      {mine ? <ImportProgress key={mine.id} job={mine} run={run?.jobId === mine.id ? run : null} runner={runner} actions={actions} /> : null}
      <div role="status" className={finished ? "flex flex-wrap items-center justify-between gap-3 border-l-[3px] border-success bg-callout px-3 py-2" : ""}>
        {finished ? <>
          <p className="m-0 text-sm text-text-primary">Imported {countsText(finished.created)} from {IMPORT_SOURCE[finished.kind]}.</p>
          <div className="flex flex-wrap gap-2">
            <ButtonLink size="sm" href={openHref(finished)}>Open</ButtonLink>
            {finished.canUndo ? <Button size="sm" onClick={() => askUndo(finished)}>Undo import</Button> : null}
          </div>
        </> : null}
      </div>
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
        <h2 id="imports-title" className="type-card-title m-0">{past.length ? "Past imports" : "Imports"}</h2>
        {past.length || mine ? add : null}
      </div>
      {past.length ? <DataTable
        label="Past imports"
        rows={past}
        rowKey={(job) => job.id}
        rowName={(job) => job.name}
        columns={[
          { key: "name", header: "Import", cell: (job) => <RowTitle icon={<FileDown size={16} aria-hidden="true" />}>{job.name}</RowTitle> },
          { key: "status", header: "Status", width: "w-28", cell: (job) => <StatusPill tone={TONES[job.status]}>{IMPORT_STATUS_LABELS[job.status]}</StatusPill> },
          { key: "source", header: "From", width: "w-28", from: "lg", cell: (job) => IMPORT_SOURCE[job.kind] },
          { key: "made", header: "Made", width: "w-48", from: "lg", cell: (job) => job.status === "RUNNING" ? `${countsText(job.created)} of ${countsText(job.expected)}` : countsText(job.created) },
          { key: "date", header: "Date", width: "w-28", from: "md", cell: (job) => <time dateTime={new Date(job.createdAt).toISOString()}>{importDay(job.createdAt)}</time> },
          { key: "by", header: "By", width: "w-32", from: "xl", cell: (job) => job.createdBy.label },
          { key: "undone", header: "Undone on", from: "details", cell: (job) => job.undoneAt ? <time dateTime={new Date(job.undoneAt).toISOString()}>{importDay(job.undoneAt)}</time> : "No" },
          { key: "notes", header: "Notes", from: "details", cell: (job) => job.warnings.length ? notesLabel(job) : "None" },
        ]}
        details="button"
        button={(job) => job.status === "COMPLETED" ? { key: "open", label: "Open", icon: ArrowUpRight, href: openHref(job) } : null}
        actions={(job) => [
          ...(job.warnings.length ? [{ key: "notes", label: "View notes", icon: StickyNote, onSelect: () => setReading(job.id) }] : []),
          ...(job.canUndo ? [{ key: "undo", label: "Undo import", icon: Undo2, danger: true, onSelect: () => askUndo(job) }] : []),
        ]}
      /> : mine ? null : <div className="flex flex-col items-start gap-4 border-y border-border py-8">
        <p className="m-0 max-w-[60ch] text-text-secondary">Nothing imported yet. Bring in Markdown, CSV or a Notion export.</p>
        {add}
      </div>}
    </div> : null}
    {adding ? <NewImportDialog workspaceId={workspaceId} onClose={() => setAdding(false)} onStarted={(job, plan) => { setAdding(false); void runner.begin(job, plan); }} /> : null}
    {noted ? <Modal title={`${notesLabel(noted)} about ${noted.name}`} description="What was left out or changed on the way in." onClose={() => setReading(null)}>
      <ul className="m-0 max-h-[60dvh] list-disc space-y-1.5 overflow-y-auto pl-5 text-sm leading-6 text-text-secondary">{noted.warnings.map((warning, index) => <li key={`${index}:${warning}`} className="wrap-anywhere">{warning}</li>)}</ul>
    </Modal> : null}
    {undoing ? <ConfirmDialog title="Undo this import?" confirm="Undo import" working="Undoing…" danger busy={actions.undo.isPending} error={importError(actions.undo.error, "The import could not be undone. Please try again.")}
      onConfirm={() => actions.undo.mutate({ jobId: undoing.id }, { onSuccess: () => { setUndoing(null); if (run?.jobId === undoing.id) runner.clear(); } })} onClose={() => setUndoing(null)}>
      <p className="m-0">{undoing.kind === "CSV_TASKS" ? "Its tasks are deleted, except those with comments, links or changes since. Those stay and are listed here." : "Its pages and databases move to the trash, with anything added under them since. You can restore them from there."}</p>
      <p className="m-0 mt-2">An import can be undone for {IMPORT_UNDO_DAYS} days.</p>
    </ConfirmDialog> : null}
  </section>;
}
