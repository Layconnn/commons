"use client";

import { CircleDot, ExternalLink, GitCommitHorizontal, GitPullRequest, Link2, Plus, RefreshCw, Unlink } from "lucide-react";
import { useRef, useState } from "react";

import type { GitHubLinkView } from "@repo/validators/github";
import { ActionModal } from "@/components/common/ActionModal";
import { UserAvatar } from "@/components/common/UserAvatar";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { recordHeading } from "@/components/decision/recordStyles";
import { Button } from "@/components/ui/Button";
import { DataTable, RowTitle } from "@/components/ui/DataTable";
import { useCopyLink } from "@/components/work/useCopyLink";
import { githubError, useGitHubLinkActions, useGitHubLinks, useGitHubStatus } from "@/hooks/useGitHub";
import { githubRefLabel } from "@/lib/work/github-urls";
import { EMPTY_COPY } from "@/lib/work/labels";

import { AddLinkDialog } from "./AddLinkDialog";
import { linkLabel } from "./linkLabel";
import { LinkStateBadge } from "./LinkStateBadge";

// Linked pull requests, issues and commits of a task or a decision (work
// FRD, F3.3, F13, FR-52 to FR-54, FR-60): state, author (the member when
// their GitHub sign-in matches), whether it closes the task, and Add link,
// Refresh and Remove for manual links. Live: github.changed refetches the
// list in every tab (lib/live/rules.ts), including after a webhook.
export type GitHubLinksProps = { workspaceId: string; target: { taskId: string } | { decisionId: string } };

const KIND_NOUN = { PULL_REQUEST: "Pull request", ISSUE: "Issue", COMMIT: "Commit" } as const;

function KindIcon({ kind }: { kind: GitHubLinkView["kind"] }) {
  const props = { size: 16, "aria-hidden": true, className: "shrink-0 text-text-muted" } as const;
  if (kind === "ISSUE") return <CircleDot {...props} />;
  if (kind === "COMMIT") return <GitCommitHorizontal {...props} />;
  return <GitPullRequest {...props} />;
}

function Author({ author }: { author: GitHubLinkView["author"] }) {
  if (author.member) {
    return <span className="inline-flex min-w-0 items-center gap-1.5">
      <UserAvatar name={author.member.label} photo={author.member.avatarKey} className="size-6" />
      <span className="min-w-0 truncate">{author.member.label}</span>
    </span>;
  }
  return author.login ? <span className="min-w-0 truncate">@{author.login}</span> : null;
}

const nounOf = (link: GitHubLinkView) => KIND_NOUN[link.kind].toLowerCase();

function RefreshDialog({ workspaceId, link, onClose }: { workspaceId: string; link: GitHubLinkView; onClose: () => void }) {
  const { refreshLink } = useGitHubLinkActions(workspaceId);
  return <ActionModal title="Refresh from GitHub?" description={<>Commons reads “{linkLabel(link)}” again and shows its title and state as they are now.</>} confirmLabel="Refresh" busyLabel="Refreshing…"
    busy={refreshLink.isPending} error={githubError(refreshLink.error, "Could not refresh the link. Please try again.")} onClose={onClose}
    onConfirm={() => refreshLink.mutate({ workspaceId, linkId: link.id }, { onSuccess: onClose })} />;
}

function RemoveDialog({ workspaceId, link, onClose, onRemoved }: { workspaceId: string; link: GitHubLinkView; onClose: () => void; onRemoved: () => void }) {
  const { remove } = useGitHubLinkActions(workspaceId);
  return <ActionModal title="Remove this link?" description={<>“{linkLabel(link)}” leaves this list. The {nounOf(link)} stays on GitHub.</>} confirmLabel="Remove link" busyLabel="Removing…" danger
    busy={remove.isPending} error={githubError(remove.error, "Could not remove the link. Please try again.")} onClose={onClose}
    onConfirm={() => remove.mutate({ workspaceId, linkId: link.id }, { onSuccess: () => { onClose(); onRemoved(); } })} />;
}

function LinkTable({ workspaceId, items, closesWhat, onRemoved }: { workspaceId: string; items: GitHubLinkView[]; closesWhat: string; onRemoved: () => void }) {
  const [dialog, setDialog] = useState<{ kind: "refresh" | "remove"; link: GitHubLinkView } | null>(null);
  const { copyLink, notice } = useCopyLink();
  const close = () => setDialog(null);
  return <>
    <DataTable
      label="GitHub links"
      rows={items}
      rowKey={(link) => link.id}
      rowName={linkLabel}
      button={(link) => ({ key: "open", label: "Open on GitHub", icon: ExternalLink, href: link.url, external: true })}
      actions={(link) => [
        { key: "copy", label: "Copy link", icon: Link2, onSelect: () => void copyLink(link.url) },
        ...(link.viewer.canRefresh ? [{ key: "refresh", label: "Refresh", icon: RefreshCw, onSelect: () => setDialog({ kind: "refresh" as const, link }) }] : []),
        ...(link.viewer.canRemove ? [{ key: "remove", label: "Remove link", icon: Unlink, danger: true, onSelect: () => setDialog({ kind: "remove" as const, link }) }] : []),
      ]}
      columns={[
        { key: "title", header: "Title", cell: (link) => <RowTitle icon={<KindIcon kind={link.kind} />}>
          <a href={link.url} target="_blank" rel="noreferrer noopener" className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring">
            <span className="sr-only">{KIND_NOUN[link.kind]}: </span>{linkLabel(link)}<span className="sr-only"> (opens GitHub)</span>
          </a>
        </RowTitle> },
        { key: "state", header: "State", width: "w-32", from: "sm", cell: (link) => link.kind === "COMMIT" ? <span className="text-text-muted">Commit</span> : <LinkStateBadge kind={link.kind} state={link.state} reviewRequested={link.reviewRequested} /> },
        { key: "author", header: "Author", width: "w-36", from: "lg", cell: (link) => <Author author={link.author} /> },
        { key: "closes", header: "Closes", width: "w-40", from: "xl", cell: (link) => link.closing ? closesWhat : <span className="text-text-muted">No</span> },
        { key: "ref", header: "Reference", from: "details", cell: (link) => githubRefLabel(link) },
        { key: "origin", header: "Linked", from: "details", cell: (link) => link.origin === "MANUAL" ? "Added by hand" : "Linked by GitHub" },
      ]}
    />
    {notice}
    {dialog?.kind === "refresh" ? <RefreshDialog workspaceId={workspaceId} link={dialog.link} onClose={close} /> : null}
    {dialog?.kind === "remove" ? <RemoveDialog workspaceId={workspaceId} link={dialog.link} onClose={close} onRemoved={onRemoved} /> : null}
  </>;
}

export function GitHubLinks({ workspaceId, target }: GitHubLinksProps) {
  const links = useGitHubLinks(workspaceId, target);
  const status = useGitHubStatus(workspaceId);
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const headingId = `github-links-${"taskId" in target ? target.taskId : target.decisionId}`;
  const items = links.data ?? [];
  const configured = status.data?.configured ?? false;
  const code = links.error?.data?.code;
  // Not built or no access: the section stays out of the way.
  if (code === "SERVICE_UNAVAILABLE" || code === "NOT_FOUND" || code === "FORBIDDEN") return null;
  const isTask = "taskId" in target;
  const focusAdd = () => requestAnimationFrame(() => addButton.current?.focus());

  return <section aria-labelledby={headingId} className="min-w-0">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id={headingId} className={isTask ? "type-section-title m-0" : recordHeading}>{items.length ? `GitHub · ${items.length}` : "GitHub"}</h2>
      {links.data ? <Button ref={addButton} variant="secondary" size="sm" icon={<Plus size={14} aria-hidden="true" />} onClick={() => setAdding(true)}>Add link</Button> : null}
    </div>
    {links.isLoading ? <div className="py-4"><LoadingState label="Loading GitHub links…" /></div> : null}
    {links.error && !links.data ? <div className="py-4"><ErrorState title="Could not load GitHub links" onRetry={() => void links.refetch()} retrying={links.isFetching} /></div> : null}
    {links.data && !items.length ? <p className="m-0 mt-3 max-w-[62ch] text-text-secondary">
      {isTask ? "No pull requests, issues or commits yet. Put the task key in a pull request title or branch, or add a link." : "No pull requests, issues or commits link to this decision yet. Paste this decision's link in a pull request description, or add a link."}
    </p> : null}
    {items.length ? <div className="mt-3"><LinkTable workspaceId={workspaceId} items={items} closesWhat={isTask ? "Closes this task" : "Yes"} onRemoved={focusAdd} /></div> : null}
    {status.data && !configured ? <p className="m-0 mt-2 text-xs leading-5 text-text-muted">{EMPTY_COPY.githubNotSetUp}</p> : null}
    {adding ? <AddLinkDialog workspaceId={workspaceId} target={target} configured={configured} onClose={() => { setAdding(false); focusAdd(); }} /> : null}
  </section>;
}
