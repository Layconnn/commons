"use client";

import { Play, Square } from "lucide-react";
import { useRef, useState } from "react";

import type { ImportJobView } from "@repo/validators/enterprise";
import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { importError, type ImportRun, type useImportActions, type useImportRun } from "@/hooks/useImports";
import { countsText, IMPORT_SOURCE, progressText, totalOf } from "@/lib/imports/labels";
import { planFiles } from "@/lib/imports/plan";

import { readFiles, readProblem, SOURCES } from "./NewImportDialog";

// The person's import in progress (H7 FRD, F8.3, FR-53): how far it is, and
// Resume when it was paused, closed or cut off. Another tab may be the one
// sending it; resuming here as well makes nothing twice.

type Runner = Pick<ReturnType<typeof useImportRun>, "begin" | "pause" | "resume" | "clear">;
type Actions = Pick<ReturnType<typeof useImportActions>, "cancel" | "undo">;

export function ImportProgress({ job, run, runner, actions }: { job: ImportJobView; run: ImportRun | null; runner: Runner; actions: Actions }) {
  const input = useRef<HTMLInputElement>(null);
  const [needsFile, setNeedsFile] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const sending = run?.state === "sending";
  const done = totalOf(job.created);
  const total = Math.max(1, totalOf(job.expected));
  const percent = Math.min(100, Math.round((done / total) * 100));
  // The same files give the same batches. A CSV's column choices aren't in
  // the file, so a CSV goes on only where it was started.
  const source = job.kind === "MARKDOWN" || job.kind === "NOTION" ? job.kind : null;

  const resume = async () => {
    setProblem(null);
    if (await runner.resume(job)) return;
    setNeedsFile(true);
  };
  const again = async (files: File[]) => {
    if (!source || !files.length) return;
    setProblem(null);
    try {
      const read = await readFiles(source, files);
      const plan = read.source === "CSV" ? null : planFiles(read.source, read.name, read.parsed);
      if (!plan || (["pages", "databases", "rows", "tasks"] as const).some((key) => plan.expected[key] !== job.expected[key])) {
        setProblem("These aren’t the files this import started with.");
        return;
      }
      setNeedsFile(false);
      void runner.begin(job, plan);
    } catch (error) {
      setProblem(readProblem(error));
    }
  };

  return <section aria-labelledby="import-progress" className="rounded-sm border border-border bg-surface p-4 sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 id="import-progress" className="m-0 text-sm font-semibold wrap-anywhere">{sending ? "Importing" : "Unfinished import:"} {job.name}</h2>
        <p role="status" className="m-0 mt-1 text-[0.8125rem] text-text-secondary">{sending ? progressText(job.created, job.expected) : `Paused, or going on in another tab. ${done.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} created.`}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {sending ? <Button size="sm" onClick={runner.pause}>Pause</Button> : <Button size="sm" variant="primary" icon={<Play size={14} aria-hidden="true" />} onClick={() => void resume()}>Resume</Button>}
        <Button size="sm" variant="ghost" icon={<Square size={13} aria-hidden="true" />} onClick={() => { actions.cancel.reset(); setStopping(true); }}>Cancel import</Button>
      </div>
    </div>
    <div role="progressbar" aria-label={`Importing ${job.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="mt-3 h-2 overflow-hidden rounded-full bg-surface-active">
      <div className="h-full bg-brand-action transition-[width] duration-200 motion-reduce:transition-none" style={{ width: `${percent}%` }} />
    </div>
    <p className="m-0 mt-2.5 text-xs text-text-muted">{sending ? "Keep this page open. Leaving pauses the import; you can resume it here for 24 hours." : "You can resume for 24 hours after it started. After that it stops, and what it made is kept."}</p>
    {run?.error ? <p role="alert" className="m-0 mt-3 text-sm text-danger">{run.error}</p> : null}
    {needsFile && !sending ? source ? <div className="mt-3 flex flex-wrap items-center gap-3">
      <p role="status" className="m-0 text-sm text-text-secondary">This browser no longer has the files. Choose the same ones to go on.</p>
      <input ref={input} type="file" className="sr-only" tabIndex={-1} aria-label="Files to resume with" accept={SOURCES[source].accept} multiple={SOURCES[source].multiple} onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ""; void again(files); }} />
      <Button size="sm" onClick={() => input.current?.click()}>Choose files</Button>
    </div> : <p role="status" className="m-0 mt-3 text-sm text-text-secondary">This import can only go on in the browser it started in. Resume it there, or cancel it and import the file again.</p> : null}
    {problem ? <p role="alert" className="m-0 mt-3 text-sm text-danger">{problem}</p> : null}
    {stopping ? <StopDialog job={job} actions={actions} onStopped={runner.clear} onClose={() => setStopping(false)} /> : null}
  </section>;
}

// Stopping keeps what was made, or puts it away again (FR-53).
function StopDialog({ job, actions, onStopped, onClose }: { job: ImportJobView; actions: Actions; onStopped: () => void; onClose: () => void }) {
  const made = totalOf(job.created);
  const busy = actions.cancel.isPending || actions.undo.isPending;
  const error = importError(actions.cancel.error ?? actions.undo.error, "The import could not be cancelled. Please try again.");
  const stop = (undo: boolean) => actions.cancel.mutate({ jobId: job.id }, {
    onSuccess: (stopped) => {
      onStopped();
      if (undo && stopped.canUndo) actions.undo.mutate({ jobId: job.id }, { onSuccess: onClose });
      else onClose();
    },
  });
  return <Modal title="Cancel this import?" initialFocus="[data-cancel]" onClose={onClose} busy={busy}>
    <p className="m-0 text-sm leading-6 text-text-secondary">{made ? `It has created ${countsText(job.created)} from ${IMPORT_SOURCE[job.kind]} so far. Keep them, or remove them as well. You can also undo it later, for 7 days.` : "It hasn’t created anything yet."}</p>
    {error ? <p role="alert" className="m-0 mt-3 text-sm text-danger">{error}</p> : null}
    <div className="mt-5 flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:flex-wrap sm:justify-end">
      <Button data-cancel="" variant="ghost" onClick={onClose} disabled={busy}>Go back</Button>
      {made ? <Button onClick={() => stop(false)} disabled={busy}>Cancel and keep</Button> : null}
      <Button variant="danger" onClick={() => stop(made > 0)} disabled={busy}>{busy ? "Cancelling…" : made ? "Cancel and remove" : "Cancel import"}</Button>
    </div>
  </Modal>;
}
