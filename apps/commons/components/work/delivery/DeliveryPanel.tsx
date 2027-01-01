"use client";

import { CalendarDays, Circle, CircleCheck, CircleDashed, CircleDot, CircleEllipsis, CircleX, FolderKanban, GitMerge, GitPullRequest, ListPlus, Plus, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import type { DeliveryLinkItem, DeliveryView, TaskListItem, TaskStatusValue } from "@repo/validators/task";
import { ErrorState } from "@/components/common/StateNotice";
import { recordHeading } from "@/components/decision/recordStyles";
import { GitHubLinks } from "@/components/work/github/GitHubLinks";
import { TaskForm } from "@/components/work/tasks/TaskForm";
import { Button } from "@/components/ui/Button";
import { SectionLabel, StatusPill } from "@/components/ui/Canopy";
import { EMPTY_COPY, linkStateLabel, PROJECT_STATUS_LABELS, STATUS_LABELS } from "@/lib/work/labels";
import { BOARD_STATUS_ORDER } from "@/lib/work/statuses";

import { DeliveryChipView } from "./DeliveryChip";
import { FollowUpsDialog } from "./FollowUpsDialog";
import { MoveToReplacement } from "./MoveToReplacement";
import { deliveryError, useDeliveryView, useFollowUpCandidates } from "./useDelivery";

// A decision's Delivery section (work FRD, F6, FR-21, FR-25, FR-60): progress
// ("3 of 5 done · 1 canceled"), counts per status, the tasks serving it (open
// first), the projects that list it, and pull requests linked to its tasks
// (row 7's GitHubLinks lists and adds the decision's own links), with "Add
// task" and "Create tasks from follow-ups". Live: any task, project or link
// change refreshes delivery.forDecision (task.changed, project.changed,
// github.changed with x), and Delivered arrives as decision.edited.
export type DeliveryPanelProps = { workspaceId: string; decisionId: string };

export const STATUS_ICON: Record<TaskStatusValue, LucideIcon> = {
  BACKLOG: CircleDashed,
  TODO: Circle,
  IN_PROGRESS: CircleDot,
  IN_REVIEW: CircleEllipsis,
  DONE: CircleCheck,
  CANCELED: CircleX,
};

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const dayMonth = (value: Date | string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(value));
const localDayMonth = (value: Date | string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(new Date(value));

// "3 of 5 done · 1 canceled": progress is Done over the tasks not Canceled.
export function progressText(summary: Pick<DeliveryView["summary"], "total" | "done" | "canceled">): string {
  const counted = summary.total - summary.canceled;
  const base = `${summary.done} of ${counted} done`;
  return summary.canceled ? `${base} · ${summary.canceled} canceled` : base;
}

export function StatusLabel({ status }: { status: TaskStatusValue }) {
  const Icon = STATUS_ICON[status];
  const done = status === "DONE";
  return <span className={`inline-flex items-center gap-1 text-xs ${done ? "text-success" : status === "CANCELED" ? "text-text-muted" : "text-text-secondary"}`}>
    <Icon size={13} aria-hidden="true" />{STATUS_LABELS[status]}
  </span>;
}

function TaskRow({ task, workspaceId }: { task: TaskListItem; workspaceId: string }) {
  const closed = task.status === "DONE" || task.status === "CANCELED";
  return <li className="canopy-row grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-1 border-t border-border-subtle px-4 py-2.5 first:border-t-0 sm:grid-cols-[4.5rem_minmax(0,1fr)_9rem_7.5rem_5rem] sm:items-center">
    <span className="text-xs text-text-muted">{task.key}</span>
    <Link href={`/workspace/${workspaceId}/tasks/${encodeURIComponent(task.key)}`} className={`min-w-0 wrap-anywhere text-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring ${closed ? "text-text-muted" : "font-medium text-text-primary"}`}>
      {task.title}
    </Link>
    <span className="col-start-2 min-w-0 truncate text-xs text-text-secondary sm:col-start-auto">
      <span className="sr-only">Assignee: </span>{task.assignee ? (task.assignee.member ? task.assignee.label : "Former member") : <span className="text-text-muted">No assignee</span>}
    </span>
    <span className="col-start-2 sm:col-start-auto"><span className="sr-only">Status: </span><StatusLabel status={task.status} /></span>
    <span className="col-start-2 text-xs text-text-muted sm:col-start-auto">
      {task.dueOn ? <span className="inline-flex items-center gap-1"><CalendarDays size={12} aria-hidden="true" /><span className="sr-only">Due </span><time dateTime={new Date(task.dueOn).toISOString().slice(0, 10)}>{dayMonth(task.dueOn)}</time></span> : null}
    </span>
  </li>;
}

function LinkRow({ link }: { link: DeliveryLinkItem }) {
  const Icon = link.state === "MERGED" ? GitMerge : GitPullRequest;
  const ref = link.number ? `${link.repoFullName}#${link.number}` : `${link.repoFullName}@${(link.sha ?? "").slice(0, 7)}`;
  return <li className="flex min-w-0 items-start gap-2.5 border-t border-border-subtle px-4 py-2.5 first:border-t-0">
    <Icon size={15} aria-hidden="true" className={`mt-0.5 shrink-0 ${link.state === "MERGED" ? "text-brand-link" : "text-text-muted"}`} />
    <div className="min-w-0 flex-1">
      <a href={link.url} target="_blank" rel="noreferrer" className="wrap-anywhere text-sm font-medium text-text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring">{link.title || ref}</a>
      <p className="m-0 mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-text-muted">
        <span>{ref}</span>
        {link.author.member || link.author.login ? <span>by {link.author.member?.label ?? link.author.login}</span> : null}
        {link.taskKey ? <span>· {link.taskKey}</span> : null}
      </p>
    </div>
    <StatusPill tone={link.state === "MERGED" ? "decided" : link.state === "OPEN" || link.state === "DRAFT" ? "proposal" : "neutral"} className="!py-px">
      {linkStateLabel(link.state, link.reviewRequested)}
    </StatusPill>
  </li>;
}

export function DeliveryPanel({ workspaceId, decisionId }: DeliveryPanelProps) {
  const view = useDeliveryView(workspaceId, decisionId);
  const replaced = view.data?.decision.status === "SUPERSEDED";
  const candidates = useFollowUpCandidates(workspaceId, decisionId, Boolean(view.data) && !replaced);
  const [adding, setAdding] = useState(false);
  const [followUps, setFollowUps] = useState(false);

  if (view.isLoading) {
    return <section aria-labelledby="delivery-heading" className="min-w-0">
      <h2 id="delivery-heading" className={recordHeading}>Delivery</h2>
      <div role="status" aria-label="Loading delivery" className="mt-3 h-24 animate-pulse rounded-sm bg-surface-active" />
    </section>;
  }
  if (view.error && !view.data) {
    // Until the work rows are on this server, Delivery stays out of the way.
    if (view.error.data?.code === "SERVICE_UNAVAILABLE") return null;
    return <section aria-labelledby="delivery-heading" className="min-w-0">
      <h2 id="delivery-heading" className={recordHeading}>Delivery</h2>
      <div className="mt-3"><ErrorState title="Could not load delivery" description={deliveryError(view.error, "Please try again in a moment.") ?? undefined} onRetry={() => void view.refetch()} retrying={view.isFetching} /></div>
    </section>;
  }
  if (!view.data) return null;

  const { summary, tasks, projects, decision, viewer } = view.data;
  const taskLinks = view.data.links.filter((link) => link.taskKey);
  const counted = summary.total - summary.canceled;
  const percent = counted > 0 ? Math.round((summary.done / counted) * 100) : 0;
  const hasCandidates = Boolean(candidates.data?.length);
  const statuses = BOARD_STATUS_ORDER.filter((status) => summary.byStatus[status] > 0);

  return <section aria-labelledby="delivery-heading" className="min-w-0">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2.5">
        <h2 id="delivery-heading" className={recordHeading}>Delivery</h2>
        {summary.total ? <DeliveryChipView chip={summary} /> : null}
      </div>
      <div className="flex flex-wrap gap-2">
        {hasCandidates && summary.total > 0 ? <Button size="sm" variant="ghost" icon={<ListPlus size={14} aria-hidden="true" />} onClick={() => setFollowUps(true)}>From follow-ups</Button> : null}
        {replaced ? null : <Button size="sm" variant="secondary" icon={<Plus size={14} aria-hidden="true" />} onClick={() => setAdding(true)}>Add task</Button>}
      </div>
    </div>

    {summary.delivered && summary.deliveredAt ? <p role="status" className="m-0 mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-success">
      <CircleCheck size={15} aria-hidden="true" />Delivered on <time dateTime={new Date(summary.deliveredAt).toISOString()}>{localDayMonth(summary.deliveredAt)}</time>
    </p> : null}

    {replaced ? <MoveToReplacement workspaceId={workspaceId} decisionId={decisionId} open={view.data.openOnReplaced} replacement={decision.replacement} canMove={viewer.canMoveToReplacement} /> : null}

    {summary.total ? <div className="mt-3 rounded-sm border border-border-subtle bg-surface px-4 py-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="m-0 text-sm font-medium text-text-primary">{progressText(summary)}</p>
        <p className="m-0 text-xs text-text-muted">{percent}%</p>
      </div>
      <div aria-hidden="true" className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-active">
        <div className="canopy-grow h-full rounded-full bg-live" style={{ width: `${percent}%` }} />
      </div>
      <ul aria-label="Tasks by status" className="m-0 mt-3 flex list-none flex-wrap gap-x-4 gap-y-1 p-0">
        {statuses.map((status) => <li key={status} className="inline-flex items-center gap-1.5 text-xs text-text-secondary">
          <StatusLabel status={status} /><span className="font-medium text-text-primary">{summary.byStatus[status]}</span>
        </li>)}
      </ul>
    </div> : <div className="mt-3 rounded-sm border border-dashed border-border px-4 py-5">
      <p className="m-0 text-sm text-text-secondary">{EMPTY_COPY.delivery}</p>
      {replaced ? null : <div className="mt-3 flex flex-wrap gap-2">
        {hasCandidates ? <Button size="sm" variant="primary" icon={<ListPlus size={14} aria-hidden="true" />} onClick={() => setFollowUps(true)}>Create tasks from follow-ups</Button> : null}
        <Button size="sm" variant="secondary" icon={<Plus size={14} aria-hidden="true" />} onClick={() => setAdding(true)}>Add task</Button>
      </div>}
    </div>}

    {tasks.length ? <ul aria-label="Tasks serving this decision" className="m-0 mt-3 flex list-none flex-col overflow-hidden rounded-sm border border-border-subtle bg-surface p-0">
      {tasks.map((task) => <TaskRow key={task.id} task={task} workspaceId={workspaceId} />)}
    </ul> : null}
    {summary.total > tasks.length ? <p className="m-0 mt-2 text-xs text-text-muted">Showing {tasks.length} of {plural(summary.total, "task")}. <Link href={`/workspace/${workspaceId}/tasks`} className="font-medium text-brand-link hover:underline">Open Tasks</Link></p> : null}

    {projects.length ? <div className="mt-5">
      <SectionLabel as="h3">Projects</SectionLabel>
      <ul aria-label="Projects serving this decision" className="m-0 mt-2 flex list-none flex-wrap gap-2 p-0">
        {projects.map((project) => <li key={project.id}>
          <Link href={`/workspace/${workspaceId}/projects/${project.id}`} className="inline-flex min-h-8 items-center gap-2 rounded-sm border border-border-subtle bg-surface px-3 text-sm text-text-primary hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring">
            {project.icon ? <span aria-hidden="true">{project.icon}</span> : <FolderKanban size={14} aria-hidden="true" className="text-text-muted" />}
            <span className="font-medium">{project.name}</span>
            <span className="text-xs text-text-muted">{PROJECT_STATUS_LABELS[project.status as keyof typeof PROJECT_STATUS_LABELS] ?? project.status} · {project.done} of {plural(project.total, "task")}</span>
          </Link>
        </li>)}
      </ul>
    </div> : null}

    {taskLinks.length ? <div className="mt-5">
      <SectionLabel as="h3">Pull requests from its tasks</SectionLabel>
      <ul aria-label="Pull requests from its tasks" className="m-0 mt-2 flex list-none flex-col overflow-hidden rounded-sm border border-border-subtle bg-surface p-0">
        {taskLinks.map((link) => <LinkRow key={link.id} link={link} />)}
      </ul>
    </div> : null}
    {/* H5 row 7: the decision's own GitHub links and "Add link". */}
    <div className="mt-8 empty:hidden"><GitHubLinks workspaceId={workspaceId} target={{ decisionId }} /></div>

    {/* Stays mounted, so its "Created" notice outlives the dialog. */}
    <TaskForm workspaceId={workspaceId} open={adding} onClose={() => setAdding(false)} defaults={{ decisionId }} />
    {followUps ? <FollowUpsDialog workspaceId={workspaceId} decisionId={decisionId} onClose={() => setFollowUps(false)} /> : null}
  </section>;
}
