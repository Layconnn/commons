"use client";

import { ArrowLeft, ExternalLink, GitPullRequest, LoaderCircle } from "lucide-react";
import { useId, useState } from "react";

import { ADR_BRANCH, ADR_DEFAULT_PATH, adrPathSchema } from "@repo/validators/adr";
import { timeAgo } from "@/components/activity/RecentActivity";
import { Modal } from "@/components/common/Modal";
import { DialogLayer } from "@/components/scheduling/DialogLayer";
import { Button } from "@/components/ui/Button";
import { useAdrPublish, useAdrPublishStatus, useAdrPublishTargets } from "@/hooks/useAdr";

// Publish to GitHub (work FRD, F16.3, FR-75): a manager picks a repository
// the App can write to, a folder (docs/adr) and whether names are included
// (off), sees who will be able to read the files, and publishes. Commons
// opens or updates one pull request on commons/adrs and shows its link.
// Without write access the repository explains which permission is missing.
// The last publish shows live (github.changed).

const fieldClasses = "w-full min-w-0 rounded-[10px] border border-control-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted !outline-none focus-visible:border-focus-ring focus-visible:ring-2 focus-visible:ring-focus-ring/25 disabled:opacity-60";
const linkClasses = "inline-flex items-center gap-1 font-medium text-brand-link underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring";

const GENERIC = "Could not publish. Please try again.";

export function PublishAdrsDialog({ workspaceId, onClose, onBack }: { workspaceId: string; onClose: () => void; onBack?: () => void }) {
  const ids = useId();
  const targets = useAdrPublishTargets(workspaceId);
  const status = useAdrPublishStatus(workspaceId);
  const publish = useAdrPublish(workspaceId);
  const [repoId, setRepoId] = useState<string | null>(null);
  const [path, setPath] = useState<string | null>(null);
  const [names, setNames] = useState(false);
  const [attempted, setAttempted] = useState(false);

  const list = targets.data ?? [];
  // The last repository published to, else the first writable one.
  const chosenId = repoId ?? (list.find((target) => target.repoId === status.data?.repoId) ?? list.find((target) => target.canWrite) ?? list[0])?.repoId ?? "";
  const chosen = list.find((target) => target.repoId === chosenId) ?? null;
  const folder = path ?? status.data?.path ?? ADR_DEFAULT_PATH;
  const folderCheck = adrPathSchema.safeParse(folder);
  const folderProblem = attempted && !folderCheck.success ? folderCheck.error.issues[0]?.message ?? "Use a folder like docs/adr." : null;
  const busy = publish.isPending;
  const error = publish.error ? (publish.error.data?.code === "INTERNAL_SERVER_ERROR" ? GENERIC : publish.error.message || GENERIC) : null;

  const submit = () => {
    setAttempted(true);
    if (!chosen?.canWrite || !folderCheck.success || busy) return;
    publish.mutate({ workspaceId, repoId: chosen.repoId, path: folderCheck.data, names });
  };

  const result = publish.data;
  if (result) {
    return <DialogLayer><Modal title="ADRs published" onClose={onClose} initialFocus="[data-autofocus]">
      <p role="status" className="text-sm leading-6 text-text-secondary">
        {result.createdPull ? "Commons opened a pull request" : "Commons updated the open pull request"} with {result.files} {result.files === 1 ? "file" : "files"} in <code className="font-mono text-[0.8125rem] text-text-primary">{folder}</code>.
      </p>
      <p className="mt-3 text-sm"><a href={result.pullUrl} target="_blank" rel="noreferrer" className={linkClasses}>View the pull request on GitHub <ExternalLink size={13} aria-hidden="true" /><span className="sr-only">(opens in a new tab)</span></a></p>
      <div className="mt-6 flex justify-end border-t border-border-subtle pt-4"><Button variant="primary" onClick={onClose} data-autofocus>Done</Button></div>
    </Modal></DialogLayer>;
  }

  return <DialogLayer><Modal title="Publish to GitHub" description={<>Commons writes one file per decided or superseded decision and a README to a folder, as one commit on <code className="font-mono text-[0.8125rem]">{ADR_BRANCH}</code>, and opens a pull request for you to merge. Files outside the folder are never changed.</>} onClose={onClose} busy={busy} initialFocus="select">
    <form onSubmit={(event) => { event.preventDefault(); submit(); }} noValidate className="space-y-4">
      {targets.isLoading ? <p role="status" className="text-sm text-text-muted">Loading repositories...</p> : null}
      {targets.error ? <p role="alert" className="text-sm text-danger">{targets.error.message || "Could not load repositories."} <button type="button" className="font-semibold underline" onClick={() => void targets.refetch()}>Try again</button></p> : null}
      {targets.data && !list.length ? <p className="rounded-[10px] border border-border-subtle bg-surface-subtle px-3 py-2 text-sm text-text-secondary">No repositories are connected yet. Choose repositories for the Commons GitHub App in Manage on GitHub, from Settings, GitHub.</p> : null}
      {list.length ? <>
        <div>
          <label htmlFor={`${ids}-repo`} className="mb-1.5 block text-sm font-medium text-text-primary">Repository</label>
          <select id={`${ids}-repo`} value={chosenId} onChange={(event) => setRepoId(event.target.value)} disabled={busy} className={fieldClasses} aria-describedby={chosen && !chosen.canWrite ? `${ids}-missing` : undefined}>
            {list.map((target) => <option key={target.repoId} value={target.repoId}>{target.fullName}{target.canWrite ? "" : " (no write access)"}</option>)}
          </select>
          {chosen && !chosen.canWrite ? <p id={`${ids}-missing`} role="alert" className="mt-2 text-sm text-danger">{chosen.missing}</p> : null}
        </div>
        <div>
          <label htmlFor={`${ids}-path`} className="mb-1.5 block text-sm font-medium text-text-primary">Folder</label>
          <input id={`${ids}-path`} value={folder} onChange={(event) => setPath(event.target.value)} disabled={busy} spellCheck={false} autoComplete="off" className={`${fieldClasses} font-mono`} aria-invalid={folderProblem ? true : undefined} aria-describedby={`${ids}-path-hint${folderProblem ? ` ${ids}-path-problem` : ""}`} />
          <p id={`${ids}-path-hint`} className="mt-1 text-xs text-text-muted">A folder in the repository, such as docs/adr.</p>
          {folderProblem ? <p id={`${ids}-path-problem`} role="alert" className="mt-1 text-sm text-danger">{folderProblem}</p> : null}
        </div>
        <label className="flex items-start gap-3 text-sm text-text-primary">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[var(--color-brand-link)]" checked={names} onChange={(event) => setNames(event.target.checked)} disabled={busy} />
          <span>Include people&apos;s names<span className="mt-0.5 block text-xs leading-5 text-text-muted">Off by default: published files leave out deciders and who dissented.</span></span>
        </label>
        {chosen ? <p className="rounded-[10px] border-l-2 border-warning bg-surface-subtle px-3 py-2 text-sm text-text-secondary">These files will be visible to everyone who can read <strong className="font-medium text-text-primary">{chosen.fullName}</strong>.</p> : null}
      </> : null}
      {status.data?.pullUrl ? <p className="text-xs text-text-muted">Last published{status.data.publishedAt ? ` ${timeAgo(status.data.publishedAt)}` : ""} · <a href={status.data.pullUrl} target="_blank" rel="noreferrer" className={linkClasses}>pull request<span className="sr-only"> (opens in a new tab)</span></a></p> : null}
      {error ? <p role="alert" className="rounded-[10px] border-l-2 border-danger bg-surface-subtle px-3 py-2 text-sm text-danger">{error}</p> : null}
      <div className="flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
        {onBack ? <Button variant="ghost" onClick={onBack} disabled={busy} icon={<ArrowLeft size={15} aria-hidden="true" />}>Back</Button> : <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>}
        <Button type="submit" variant="primary" disabled={busy || !chosen?.canWrite} icon={busy ? <LoaderCircle size={15} className="animate-spin" aria-hidden="true" /> : <GitPullRequest size={15} aria-hidden="true" />}>{busy ? "Publishing..." : "Publish"}</Button>
      </div>
    </form>
  </Modal></DialogLayer>;
}
