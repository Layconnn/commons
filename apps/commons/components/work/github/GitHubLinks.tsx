"use client";

import { CircleDot, ExternalLink, GitCommitHorizontal, GitPullRequest, Plus, RefreshCw, X } from "lucide-react";
import { useRef, useState } from "react";

import type { GitHubLinkView } from "@repo/validators/github";
import { UserAvatar } from "@/components/common/UserAvatar";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { recordHeading } from "@/components/decision/recordStyles";
import { Button } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/Canopy";
import { githubError, useGitHubLinkActions, useGitHubLinks, useGitHubStatus } from "@/hooks/useGitHub";
import { githubRefLabel } from "@/lib/work/github-urls";
import { EMPTY_COPY } from "@/lib/work/labels";

import { AddLinkDialog } from "./AddLinkDialog";
import { LinkStateBadge } from "./LinkStateBadge";

// Linked pull requests, issues and commits of a task or a decision (work
// FRD, F3.3, F13, FR-52 to FR-54, FR-60): state, author (the member when
// their GitHub sign-in matches), whether it closes the task, and Add link,
// Refresh and Remove for manual links. Live: github.changed refetches the
// list in every tab (lib/live/rules.ts), including after a webhook.
export type GitHubLinksProps = { workspaceId: string; target: { taskId: string } | { decisionId: string } };

const KIND_NOUN = { PULL_REQUEST: "Pull request", ISSUE: "Issue", COMMIT: "Commit" } as const;

function KindIcon({ kind }: { kind: GitHubLinkView["kind"] }) {
  const props = { size: 16, "aria-hidden": true, className: "mt-0.5 shrink-0 text-text-muted" } as const;
  if (kind === "ISSUE") return <CircleDot {...props} />;
  if (kind === "COMMIT") return <GitCommitHorizontal {...props} />;
  return <GitPullRequest {...props} />;
}

export function linkLabel(link: Pick<GitHubLinkView, "title" | "repoFullName" | "number" | "sha">): string {
  return link.title ?? githubRefLabel(link);
}

function Author({ author }: { author: GitHubLinkView["author"] }) {
  if (author.member) {
    return <span className="inline-flex min-w-0 items-center gap-1.5">
      <UserAvatar name={author.member.label} photo={author.member.avatarKey} className="size-5 text-xs" />
      <span className="min-w-0 truncate">{author.member.label}</span>
    </span>;
  }
  return author.login ? <span className="min-w-0 truncate">@{author.login}</span> : null;
}

function LinkRow({ link, workspaceId, onRemoved }: { link: GitHubLinkView; workspaceId: string; onRemoved: () => void }) {
  const { remove, refreshLink } = useGitHubLinkActions(workspaceId);
  const label = linkLabel(link);
  const noun = KIND_NOUN[link.kind];
  const error = githubError(remove.error, "Could not remove the link. Please try again.") ?? githubError(refreshLink.error, "Could not refresh the link. Please try again.");
  return <li className="flex min-w-0 items-start gap-3 px-3.5 py-3">
    <KindIcon kind={link.kind} />
    <div className="min-w-0 flex-1">
      <a href={link.url} target="_blank" rel="noreferrer noopener" className="group inline text-sm font-medium text-text-primary wrap-anywhere hover:text-brand-link hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">
        <span className="sr-only">{noun}: </span>{label}
        <ExternalLink size={12} aria-hidden="true" className="ml-1 inline align-baseline opacity-60 group-hover:opacity-100" />
        <span className="sr-only"> (opens GitHub)</span>
      </a>
      <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-muted">
        <span className="text-xs">{githubRefLabel(link)}</span>
        {link.kind === "COMMIT" ? null : <LinkStateBadge kind={link.kind} state={link.state} reviewRequested={link.reviewRequested} />}
        {link.closing ? <StatusPill tone="neutral" className="!py-px text-xs">Closes this task</StatusPill> : null}
        <Author author={link.author} />
        {link.origin === "MANUAL" ? <span>Added by hand</span> : <span>Linked by GitHub</span>}
      </div>
      {error ? <p role="alert" className="m-0 mt-1.5 text-xs text-danger">{error}</p> : null}
    </div>
    <div className="flex shrink-0 items-center gap-1">
      {link.viewer.canRefresh ? <button type="button" onClick={() => { remove.reset(); refreshLink.mutate({ workspaceId, linkId: link.id }); }} disabled={refreshLink.isPending}
        aria-label={`Refresh ${noun.toLowerCase()} ${label}`} title="Refresh from GitHub"
        className="inline-flex size-9 items-center justify-center rounded-sm text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-55">
        <RefreshCw size={15} aria-hidden="true" className={refreshLink.isPending ? "animate-spin motion-reduce:animate-none" : ""} />
      </button> : null}
      {link.viewer.canRemove ? <button type="button" onClick={() => { refreshLink.reset(); remove.mutate({ workspaceId, linkId: link.id }, { onSuccess: onRemoved }); }} disabled={remove.isPending}
        aria-label={`Remove link ${label}`} title="Remove link"
        className="inline-flex size-9 items-center justify-center rounded-sm text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-55">
        <X size={15} aria-hidden="true" />
      </button> : null}
    </div>
  </li>;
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
      <h2 id={headingId} className={isTask ? "type-canopy-label m-0" : recordHeading}>{items.length ? `GitHub · ${items.length}` : "GitHub"}</h2>
      {links.data ? <Button ref={addButton} variant="secondary" size="sm" icon={<Plus size={14} aria-hidden="true" />} onClick={() => setAdding(true)}>Add link</Button> : null}
    </div>
    {links.isLoading ? <div className="py-4"><LoadingState label="Loading GitHub links…" /></div> : null}
    {links.error && !links.data ? <div className="py-4"><ErrorState title="Could not load GitHub links" onRetry={() => void links.refetch()} retrying={links.isFetching} /></div> : null}
    {links.data && !items.length ? <p className="m-0 mt-2 max-w-[62ch] text-sm leading-6 text-text-secondary">
      {isTask ? "No pull requests, issues or commits yet. Put the task key in a pull request title or branch, or add a link." : "No pull requests, issues or commits link to this decision yet. Paste this decision's link in a pull request description, or add a link."}
    </p> : null}
    {items.length ? <ul aria-label="GitHub links" className="mt-3 divide-y divide-border-subtle rounded-sm border border-border-subtle bg-surface">
      {items.map((link) => <LinkRow key={link.id} link={link} workspaceId={workspaceId} onRemoved={focusAdd} />)}
    </ul> : null}
    {status.data && !configured ? <p className="m-0 mt-2 text-xs leading-5 text-text-muted">{EMPTY_COPY.githubNotSetUp}</p> : null}
    {adding ? <AddLinkDialog workspaceId={workspaceId} target={target} configured={configured} onClose={() => { setAdding(false); focusAdd(); }} /> : null}
  </section>;
}
