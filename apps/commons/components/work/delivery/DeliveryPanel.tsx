"use client";

import { ArrowUpRight, Circle, CircleCheck, CircleDashed, CircleDot, CircleEllipsis, CircleX, ExternalLink, FolderKanban, GitMerge, GitPullRequest, Link2, ListPlus, Plus, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import type { DeliveryView, TaskStatusValue } from "@repo/validators/task";
import { ErrorState } from "@/components/common/StateNotice";
import { recordHeading } from "@/components/decision/recordStyles";
import { projectHref, useProjectMenu } from "@/components/work/projects/ProjectActions";
import { taskHref, taskName, useTaskMenu } from "@/components/work/tasks/TaskActions";
import { TaskTitle } from "@/components/work/tasks/TaskTable";
import { useCopyLink } from "@/components/work/useCopyLink";
import { linkLabel } from "@/components/work/github/linkLabel";
import { GitHubLinks } from "@/components/work/github/GitHubLinks";
import { TaskForm } from "@/components/work/tasks/TaskForm";
import { Button } from "@/components/ui/Button";
import { SectionLabel } from "@/components/ui/Canopy";
import { DataTable, RowTitle } from "@/components/ui/DataTable";
import { EMPTY_COPY, linkStateLabel, PRIORITY_LABELS, PROJECT_STATUS_LABELS, STATUS_LABELS } from "@/lib/work/labels";
import { githubRefLabel } from "@/lib/work/github-urls";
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

export function DeliveryPanel({ workspaceId, decisionId }: DeliveryPanelProps) {
  const view = useDeliveryView(workspaceId, decisionId);
  const replaced = view.data?.decision.status === "SUPERSEDED";
  const candidates = useFollowUpCandidates(workspaceId, decisionId, Boolean(view.data) && !replaced);
  const [adding, setAdding] = useState(false);
  const taskMenu = useTaskMenu();
  const projectMenu = useProjectMenu(workspaceId);
  const { copyLink, notice } = useCopyLink();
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

    {tasks.length ? <div className="mt-3"><DataTable
      label="Tasks serving this decision"
      rows={tasks}
      rowKey={(task) => task.id}
      rowName={taskName}
      button={taskMenu.openTask}
      actions={taskMenu.actions}
      columns={[
        { key: "task", header: "Task", cell: (task) => <TaskTitle task={task} /> },
        { key: "status", header: "Status", width: "w-32", from: "sm", cell: (task) => <StatusLabel status={task.status} /> },
        { key: "assignee", header: "Assignee", width: "w-36", from: "lg", cell: (task) => task.assignee ? (task.assignee.member ? task.assignee.label : "Former member") : <span className="text-text-muted">No assignee</span> },
        { key: "due", header: "Due", width: "w-20", from: "lg", cell: (task) => task.dueOn ? <time dateTime={new Date(task.dueOn).toISOString().slice(0, 10)}>{dayMonth(task.dueOn)}</time> : <span className="text-text-muted">None</span> },
        { key: "priority", header: "Priority", from: "details", cell: (task) => PRIORITY_LABELS[task.priority] },
      ]}
    /></div> : null}
    {summary.total > tasks.length ? <p className="m-0 mt-2 text-xs text-text-muted">Showing {tasks.length} of {plural(summary.total, "task")}. <Link href={`/workspace/${workspaceId}/tasks`} className="font-medium text-brand-link hover:underline">Open Tasks</Link></p> : null}

    {projects.length ? <div className="mt-5">
      <SectionLabel as="h3">Projects</SectionLabel>
      <div className="mt-2"><DataTable
        label="Projects serving this decision"
        rows={projects}
        rowKey={(project) => project.id}
        rowName={(project) => project.name}
        button={projectMenu.openProject}
        actions={projectMenu.actions}
        columns={[
          { key: "project", header: "Project", cell: (project) => <RowTitle icon={project.icon ? <span aria-hidden="true">{project.icon}</span> : <FolderKanban size={15} aria-hidden="true" />}>
            <Link href={projectHref(workspaceId, project.id)} className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring">{project.name}</Link>
          </RowTitle> },
          { key: "status", header: "Status", width: "w-28", from: "sm", cell: (project) => PROJECT_STATUS_LABELS[project.status as keyof typeof PROJECT_STATUS_LABELS] ?? project.status },
          { key: "progress", header: "Progress", width: "w-32", from: "lg", cell: (project) => `${project.done} of ${plural(project.total, "task")}` },
        ]}
      /></div>
    </div> : null}

    {taskLinks.length ? <div className="mt-5">
      <SectionLabel as="h3">Pull requests from its tasks</SectionLabel>
      <div className="mt-2"><DataTable
        label="Pull requests from its tasks"
        rows={taskLinks}
        rowKey={(link) => link.id}
        rowName={linkLabel}
        button={(link) => ({ key: "open", label: "Open on GitHub", icon: ExternalLink, href: link.url, external: true })}
        actions={(link) => [
          ...(link.taskKey ? [{ key: "task", label: "Open task", icon: ArrowUpRight, href: taskHref({ workspaceId, key: link.taskKey }) }] : []),
          { key: "copy", label: "Copy link", icon: Link2, onSelect: () => void copyLink(link.url) },
        ]}
        columns={[
          { key: "title", header: "Pull request", cell: (link) => <RowTitle icon={link.state === "MERGED" ? <GitMerge size={15} aria-hidden="true" /> : <GitPullRequest size={15} aria-hidden="true" />}>
            <a href={link.url} target="_blank" rel="noreferrer" className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring">{linkLabel(link)}</a>
          </RowTitle> },
          { key: "state", header: "State", width: "w-28", from: "sm", cell: (link) => linkStateLabel(link.state, link.reviewRequested) },
          { key: "task", header: "Task", width: "w-24", from: "lg", cell: (link) => link.taskKey },
          { key: "author", header: "Author", width: "w-32", from: "lg", cell: (link) => link.author.member?.label ?? link.author.login ?? "Unknown" },
          { key: "ref", header: "Repository", from: "details", cell: (link) => githubRefLabel(link) },
        ]}
      /></div>
    </div> : null}
    {/* H5 row 7: the decision's own GitHub links and "Add link". */}
    <div className="mt-8 empty:hidden"><GitHubLinks workspaceId={workspaceId} target={{ decisionId }} /></div>

    {taskMenu.dialogs}
    {projectMenu.dialogs}
    {notice}
    {/* Stays mounted, so its "Created" notice outlives the dialog. */}
    <TaskForm workspaceId={workspaceId} open={adding} onClose={() => setAdding(false)} defaults={{ decisionId }} />
    {followUps ? <FollowUpsDialog workspaceId={workspaceId} decisionId={decisionId} onClose={() => setFollowUps(false)} /> : null}
  </section>;
}
