"use client";

import { FileUp, Plus, Undo2 } from "lucide-react";
import { useState } from "react";

import type { ImportJobView, ImportStatus } from "@repo/validators/enterprise";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { ConfirmDialog } from "@/components/integrations/webhooks/ConfirmDialog";
import { Button, ButtonLink } from "@/components/ui/Button";
import { StatusPill, type StatusTone } from "@/components/ui/Canopy";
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

function PastImport({ job, onUndo }: { job: ImportJobView; onUndo: () => void }) {
  const running = job.status === "RUNNING";
  return <li className="border-t border-border-subtle px-4 py-4 first:border-t-0 sm:px-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <h3 className="m-0 min-w-0 text-sm font-semibold wrap-anywhere">{job.name}</h3>
          <StatusPill tone={TONES[job.status]}>{IMPORT_STATUS_LABELS[job.status]}</StatusPill>
        </div>
        <p className="m-0 mt-1 text-[0.8125rem] text-text-secondary">{IMPORT_SOURCE[job.kind]} · {running ? `${countsText(job.created)} of ${countsText(job.expected)}` : countsText(job.created)}</p>
        <p className="m-0 mt-1 text-xs text-text-muted">By {job.createdBy.label} on <time dateTime={new Date(job.createdAt).toISOString()}>{importDay(job.createdAt)}</time>{job.undoneAt ? <>, undone <time dateTime={new Date(job.undoneAt).toISOString()}>{importDay(job.undoneAt)}</time></> : null}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {job.status === "COMPLETED" ? <ButtonLink size="sm" href={openHref(job)} aria-label={`Open ${job.name}`}>Open</ButtonLink> : null}
        {job.canUndo ? <Button size="sm" variant="ghost" icon={<Undo2 size={14} aria-hidden="true" />} aria-label={`Undo ${job.name}`} onClick={onUndo}>Undo</Button> : null}
      </div>
    </div>
    {job.warnings.length ? <details className="mt-2 text-[0.8125rem] text-text-secondary">
      <summary className="min-h-9 cursor-pointer content-center text-xs font-medium text-brand-link pointer-coarse:min-h-11">{job.warnings.length === 1 ? "1 note" : `${job.warnings.length} notes`}<span className="sr-only"> about {job.name}</span></summary>
      <ul className="m-0 max-h-64 list-disc space-y-1 overflow-y-auto pl-5">{job.warnings.map((warning, index) => <li key={`${index}:${warning}`} className="wrap-anywhere">{warning}</li>)}</ul>
    </details> : null}
  </li>;
}

export function ImportsPage({ workspaceId }: { workspaceId: string }) {
  const imports = useImports(workspaceId);
  const viewerId = useViewerId();
  const actions = useImportActions(workspaceId);
  const { run, ...runner } = useImportRun(workspaceId);
  const [adding, setAdding] = useState(false);
  const [undoing, setUndoing] = useState<ImportJobView | null>(null);
  const jobs = imports.data;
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
      <div role="status" className={finished ? "flex flex-wrap items-center justify-between gap-3 rounded-sm border border-callout-line bg-callout px-4 py-3" : ""}>
        {finished ? <>
          <p className="m-0 text-sm text-text-primary">Imported {countsText(finished.created)} from {IMPORT_SOURCE[finished.kind]}.</p>
          <div className="flex flex-wrap gap-2">
            <ButtonLink size="sm" href={openHref(finished)}>Open</ButtonLink>
            {finished.canUndo ? <Button size="sm" onClick={() => askUndo(finished)}>Undo import</Button> : null}
          </div>
        </> : null}
      </div>
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
        <h2 id="imports-title" className="type-canopy-label m-0">{past.length ? "Past imports" : "Imports"}</h2>
        {past.length || mine ? add : null}
      </div>
      {past.length ? <ul aria-label="Past imports" className="m-0 list-none overflow-hidden rounded-sm border border-border-subtle bg-surface p-0">
        {past.map((job) => <PastImport key={job.id} job={job} onUndo={() => askUndo(job)} />)}
      </ul> : mine ? null : <div className="flex flex-col items-center gap-3 rounded-sm border border-dashed border-border px-6 py-14 text-center">
        <span aria-hidden="true" className="grid size-11 place-items-center rounded-sm bg-surface-subtle text-text-muted"><FileUp size={20} /></span>
        <p className="m-0 max-w-[46ch] text-sm leading-6 text-text-secondary">Nothing imported yet. Bring in Markdown, CSV or a Notion export.</p>
        {add}
      </div>}
    </div> : null}
    {adding ? <NewImportDialog workspaceId={workspaceId} onClose={() => setAdding(false)} onStarted={(job, plan) => { setAdding(false); void runner.begin(job, plan); }} /> : null}
    {undoing ? <ConfirmDialog title="Undo this import?" confirm="Undo import" working="Undoing…" danger busy={actions.undo.isPending} error={importError(actions.undo.error, "The import could not be undone. Please try again.")}
      onConfirm={() => actions.undo.mutate({ jobId: undoing.id }, { onSuccess: () => { setUndoing(null); if (run?.jobId === undoing.id) runner.clear(); } })} onClose={() => setUndoing(null)}>
      <p className="m-0">{undoing.kind === "CSV_TASKS" ? "Its tasks are deleted, except those with comments, links or changes since. Those stay and are listed here." : "Its pages and databases move to the trash, with anything added under them since. You can restore them from there."}</p>
      <p className="m-0 mt-2">An import can be undone for {IMPORT_UNDO_DAYS} days.</p>
    </ConfirmDialog> : null}
  </section>;
}
