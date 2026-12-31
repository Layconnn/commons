"use client";

import { ExternalLink, Lock, Unplug } from "lucide-react";
import { useId, useState } from "react";

import type { GitHubConnectionView } from "@repo/validators/github";
import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";
import { githubError, useGitHubConnectionActions } from "@/hooks/useGitHub";

// One connected GitHub account or organization (work FRD, F12.3, FR-49,
// FR-59): its repositories, who connected it and when, Manage on GitHub,
// the "Why is this here?" comment setting and Disconnect (managers).

const REPOS_SHOWN = 8;
const dateOf = (value: Date | string) => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long", year: "numeric" }).format(new Date(value));

function DisconnectDialog({ workspaceId, connection, onClose }: { workspaceId: string; connection: GitHubConnectionView; onClose: () => void }) {
  const { disconnect } = useGitHubConnectionActions(workspaceId);
  const error = githubError(disconnect.error, "Could not disconnect. Please try again.");
  return <Modal title={`Disconnect ${connection.accountLogin}?`} description="Pull requests, issues and commits stop linking to tasks. Links already made stay, with their last state." onClose={onClose} busy={disconnect.isPending}>
    <div className="space-y-4">
      <p className="m-0 text-sm leading-6 text-text-secondary">The Commons app stays installed on GitHub until you remove it there with Manage on GitHub.</p>
      {error ? <p role="alert" className="m-0 text-sm text-danger">{error}</p> : null}
      <div className="flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={disconnect.isPending}>Cancel</Button>
        <Button variant="danger" disabled={disconnect.isPending} onClick={() => disconnect.mutate({ workspaceId, connectionId: connection.id }, { onSuccess: onClose })}>
          {disconnect.isPending ? "Disconnecting…" : "Disconnect"}
        </Button>
      </div>
    </div>
  </Modal>;
}

export function ConnectionCard({ workspaceId, connection, canManage }: { workspaceId: string; connection: GitHubConnectionView; canManage: boolean }) {
  const { setOptions } = useGitHubConnectionActions(workspaceId);
  const [showAll, setShowAll] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const ids = { title: useId(), comments: useId(), hint: useId() };
  const repos = showAll ? connection.repositories : connection.repositories.slice(0, REPOS_SHOWN);
  const hidden = connection.repositories.length - repos.length;
  const optionError = githubError(setOptions.error, "Could not save. Please try again.");
  const kind = connection.accountType === "Organization" ? "Organization" : "Personal account";

  return <article aria-labelledby={ids.title} className="rounded-2xl border border-border-subtle bg-surface p-5 shadow-card sm:p-6">
    <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h3 id={ids.title} className="m-0 flex min-w-0 flex-wrap items-center gap-2 text-base font-semibold text-text-primary">
          <span className="wrap-anywhere">{connection.accountLogin}</span>
          {connection.suspended ? <StatusPill tone="attention" className="!py-px text-[11px]">Suspended on GitHub</StatusPill> : <StatusPill tone="decided" className="!py-px text-[11px]">Connected</StatusPill>}
        </h3>
        <p className="m-0 mt-1 text-[0.8125rem] text-text-muted">{kind} · connected by {connection.connectedBy} on {dateOf(connection.createdAt)}</p>
      </div>
      <a href={connection.manageUrl} target="_blank" rel="noreferrer noopener" className="inline-flex min-h-9 items-center gap-2 rounded-[9px] px-3 text-[0.8125rem] font-medium text-brand-link hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring">
        Manage on GitHub <ExternalLink size={14} aria-hidden="true" /><span className="sr-only"> (opens GitHub)</span>
      </a>
    </div>
    {connection.suspended ? <p className="m-0 mt-3 rounded-[10px] border-l-2 border-attention bg-attention-soft px-3 py-2 text-sm text-attention-text">GitHub reports this installation as suspended. Nothing links until it is resumed on GitHub.</p> : null}

    <div className="mt-5">
      <h4 className="m-0 text-xs font-medium text-text-muted">{connection.repositories.length === 1 ? "1 repository" : `${connection.repositories.length} repositories`}</h4>
      {connection.repositories.length ? <ul aria-label={`Repositories of ${connection.accountLogin}`} className="mt-2 flex flex-wrap gap-2">
        {repos.map((repo) => <li key={repo.id} className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md border border-border-subtle px-2 py-1 font-mono text-xs text-text-secondary">
          {repo.isPrivate ? <><Lock size={12} aria-hidden="true" /><span className="sr-only">Private: </span></> : null}
          <span className="min-w-0 truncate">{repo.fullName}</span>
        </li>)}
        {hidden > 0 ? <li><button type="button" onClick={() => setShowAll(true)} className="min-h-8 rounded-md px-2 text-xs font-medium text-brand-link hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring">Show {hidden} more</button></li> : null}
      </ul> : <p className="m-0 mt-2 text-sm text-text-secondary">No repositories yet. Choose some in Manage on GitHub.</p>}
    </div>

    <div className="mt-5 border-t border-border-subtle pt-4">
      <label htmlFor={ids.comments} className={`flex min-h-11 items-start gap-3 ${canManage ? "cursor-pointer" : ""}`}>
        <input id={ids.comments} type="checkbox" checked={connection.whyComments} disabled={!canManage || setOptions.isPending} aria-describedby={ids.hint}
          onChange={(event) => setOptions.mutate({ workspaceId, connectionId: connection.id, whyComments: event.target.checked })}
          className="mt-0.5 size-4 shrink-0 accent-[var(--color-brand-action)]" />
        <span className="min-w-0 text-sm">
          <span className="block font-medium text-text-primary">Post &ldquo;Why is this here?&rdquo; comments on pull requests</span>
          <span id={ids.hint} className="block text-xs leading-5 text-text-muted">One comment per linked pull request naming the task and the decision it serves. Never the rationale or anyone&rsquo;s name.</span>
        </span>
      </label>
      {optionError ? <p role="alert" className="m-0 mt-2 text-sm text-danger">{optionError}</p> : null}
    </div>

    {canManage ? <div className="mt-4 flex justify-end">
      <Button variant="ghost" icon={<Unplug size={15} aria-hidden="true" />} onClick={() => setDisconnecting(true)}>Disconnect</Button>
    </div> : null}
    {disconnecting ? <DisconnectDialog workspaceId={workspaceId} connection={connection} onClose={() => setDisconnecting(false)} /> : null}
  </article>;
}
