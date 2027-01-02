"use client";

import { Building2, ExternalLink, Lock, MessageSquareText, Settings2, Unplug, UserRound } from "lucide-react";
import { useId, useState } from "react";

import type { GitHubConnectionView } from "@repo/validators/github";
import { ActionModal } from "@/components/common/ActionModal";
import { Button } from "@/components/ui/Button";
import { DataTable, RowTitle } from "@/components/ui/DataTable";
import { githubError, useGitHubConnectionActions } from "@/hooks/useGitHub";

// The connected GitHub accounts and organizations, and their repositories
// (work FRD, F12.3, FR-49, FR-59): who connected each and when, Manage on
// GitHub, the "Why is this here?" comment setting and Disconnect (managers).

const REPOS_SHOWN = 20;
const dateOf = (value: Date | string) => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long", year: "numeric" }).format(new Date(value));
const repoCount = (count: number) => (count === 1 ? "1 repository" : `${count} repositories`);

function DisconnectDialog({ workspaceId, connection, onClose }: { workspaceId: string; connection: GitHubConnectionView; onClose: () => void }) {
  const { disconnect } = useGitHubConnectionActions(workspaceId);
  return <ActionModal title={`Disconnect ${connection.accountLogin}?`} description="Pull requests, issues and commits stop linking to tasks. Links already made stay, with their last state."
    confirmLabel="Disconnect" busyLabel="Disconnecting…" danger busy={disconnect.isPending} error={githubError(disconnect.error, "Could not disconnect. Please try again.")} onClose={onClose}
    onConfirm={() => disconnect.mutate({ workspaceId, connectionId: connection.id }, { onSuccess: onClose })}>
    <p className="m-0 text-sm leading-6 text-text-secondary">The Commons app stays installed on GitHub until you remove it there with Manage on GitHub.</p>
  </ActionModal>;
}

function CommentsDialog({ workspaceId, connection, onClose }: { workspaceId: string; connection: GitHubConnectionView; onClose: () => void }) {
  const { setOptions } = useGitHubConnectionActions(workspaceId);
  const [on, setOn] = useState(connection.whyComments);
  const id = useId();
  return <ActionModal title="Comments on pull requests" description={connection.accountLogin} confirmLabel="Save" busy={setOptions.isPending}
    error={githubError(setOptions.error, "Could not save. Please try again.")} onClose={onClose}
    onConfirm={() => setOptions.mutate({ workspaceId, connectionId: connection.id, whyComments: on }, { onSuccess: onClose })}>
    <label htmlFor={id} className="flex min-h-11 cursor-pointer items-start gap-3">
      <input id={id} type="checkbox" checked={on} disabled={setOptions.isPending} aria-describedby={`${id}-hint`} onChange={(event) => setOn(event.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--color-brand-action)]" />
      <span className="min-w-0 text-sm">
        <span className="block font-semibold text-text-primary">Post &ldquo;Why is this here?&rdquo; comments on pull requests</span>
        <span id={`${id}-hint`} className="block leading-6 text-text-secondary">One comment per linked pull request naming the task and the decision it serves. Never the rationale or anyone&rsquo;s name.</span>
      </span>
    </label>
  </ActionModal>;
}

export function ConnectionTables({ workspaceId, connections, canManage }: { workspaceId: string; connections: GitHubConnectionView[]; canManage: boolean }) {
  const [dialog, setDialog] = useState<{ kind: "comments" | "disconnect"; id: string } | null>(null);
  const [showAll, setShowAll] = useState(false);
  const reposId = useId();
  const close = () => setDialog(null);
  // The dialog follows the list, so a connection someone else removed closes it.
  const current = dialog ? connections.find((connection) => connection.id === dialog.id) : undefined;
  const suspended = connections.filter((connection) => connection.suspended);
  const repos = connections.flatMap((connection) => connection.repositories.map((repo) => ({ ...repo, connection })));
  const shown = showAll ? repos : repos.slice(0, REPOS_SHOWN);

  return <div className="min-w-0 space-y-10">
    <div className="min-w-0">
      {suspended.length ? <p className="m-0 mb-4 border-l-2 border-attention bg-attention-soft px-3 py-2 text-sm text-attention-text">GitHub reports the installation of {suspended.map((connection) => connection.accountLogin).join(" and ")} as suspended. Nothing links until it is resumed on GitHub.</p> : null}
      <DataTable
        label="GitHub connections"
        rows={connections}
        rowKey={(connection) => connection.id}
        rowName={(connection) => connection.accountLogin}
        button={(connection) => ({ key: "manage", label: "Manage on GitHub", icon: ExternalLink, href: connection.manageUrl, external: true })}
        actions={(connection) => canManage ? [
          { key: "comments", label: "Change comments", icon: MessageSquareText, onSelect: () => setDialog({ kind: "comments", id: connection.id }) },
          { key: "disconnect", label: "Disconnect", icon: Unplug, danger: true, onSelect: () => setDialog({ kind: "disconnect", id: connection.id }) },
        ] : []}
        columns={[
          { key: "account", header: "Account", cell: (connection) => <RowTitle icon={connection.accountType === "Organization" ? <Building2 size={16} aria-hidden="true" /> : <UserRound size={16} aria-hidden="true" />}>{connection.accountLogin}</RowTitle> },
          { key: "state", header: "State", width: "w-44", from: "sm", cell: (connection) => connection.suspended ? "Suspended on GitHub" : "Connected" },
          { key: "repositories", header: "Repositories", width: "w-32", from: "lg", cell: (connection) => repoCount(connection.repositories.length) },
          { key: "comments", header: "“Why is this here?”", width: "w-36", from: "xl", cell: (connection) => connection.whyComments ? "Comments on" : "Comments off" },
          { key: "type", header: "Type", from: "details", cell: (connection) => connection.accountType === "Organization" ? "Organization" : "Personal account" },
          { key: "by", header: "Connected by", from: "details", cell: (connection) => `${connection.connectedBy} on ${dateOf(connection.createdAt)}` },
        ]}
      />
    </div>

    <section aria-labelledby={reposId} className="min-w-0">
      <h2 id={reposId} className="type-section-title m-0">{repos.length ? repoCount(repos.length) : "Repositories"}</h2>
      {repos.length ? <div className="mt-3"><DataTable
        label="Repositories"
        rows={shown}
        rowKey={(repo) => `${repo.connection.id}-${repo.id}`}
        rowName={(repo) => repo.fullName}
        details={false}
        button={(repo) => ({ key: "open", label: "Open on GitHub", icon: ExternalLink, href: `https://github.com/${repo.fullName}`, external: true })}
        actions={(repo) => [{ key: "access", label: "Choose repositories on GitHub", icon: Settings2, href: repo.connection.manageUrl, external: true }]}
        columns={[
          { key: "name", header: "Repository", cell: (repo) => repo.fullName },
          { key: "access", header: "Access", width: "w-28", from: "sm", cell: (repo) => repo.isPrivate ? <span className="flex items-center gap-1.5"><Lock size={13} aria-hidden="true" />Private</span> : "Public" },
          { key: "account", header: "Account", width: "w-36", from: "lg", cell: (repo) => repo.connection.accountLogin },
        ]}
        footer={repos.length > shown.length ? <Button size="sm" className="mt-3" onClick={() => setShowAll(true)}>Show {repos.length - shown.length} more</Button> : null}
      /></div> : <p className="m-0 mt-2 text-sm text-text-secondary">No repositories yet. Choose some in Manage on GitHub.</p>}
    </section>

    {current && dialog?.kind === "comments" ? <CommentsDialog workspaceId={workspaceId} connection={current} onClose={close} /> : null}
    {current && dialog?.kind === "disconnect" ? <DisconnectDialog workspaceId={workspaceId} connection={current} onClose={close} /> : null}
  </div>;
}
