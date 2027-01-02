"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpRight, CalendarDays, CheckCircle2, ChevronLeft, Link2, Pencil, Plus, Trash2, X } from "lucide-react";
import { useCallback, useId, useState } from "react";

import type { ProjectDetail, ProjectStatusValue } from "@repo/validators/project";
import { TASK_STATUSES, type BoardGroup } from "@repo/validators/task";
import { ActionModal } from "@/components/common/ActionModal";
import { Markdown } from "@/components/common/Markdown";
import { Modal } from "@/components/common/Modal";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { UserAvatar } from "@/components/common/UserAvatar";
import { Button } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
import { metaDot, metaLine } from "@/components/ui/metaLine";
import { ContextPanel, StatusPill } from "@/components/ui/Canopy";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Board } from "@/components/work/board/Board";
import { DeliveryChip } from "@/components/work/delivery/DeliveryChip";
import { useCopyLink } from "@/components/work/useCopyLink";
import { TaskForm, useCreateTaskShortcut } from "@/components/work/tasks/TaskForm";
import { PROJECT_STATUS_LABELS, STATUS_LABELS } from "@/lib/work/labels";
import { trpc } from "@/lib/trpc/api-client";

import { CompleteProjectDialog } from "./CompleteProjectDialog";
import { ProjectForm } from "./ProjectForm";
import { PROJECT_STATUS_TONES, fieldClasses, formatDay, isLate, progressLabel, progressPercent } from "./projectUI";

// A project's page (work FRD, F8.2, FR-31 to FR-34): the header (icon, name,
// status, lead, target date), Overview (description, the decisions it
// serves with their delivery chips, progress by status, overdue tasks) and
// Tasks (the board for this project; a column's + and New task prefill the
// project and, when it serves exactly one decision, that decision, FR-34).
// Completing with open tasks asks what to do with them (F8.3); the creator
// or a manager can delete it (FR-33). Live: project.changed and
// task.changed refetch project.get and task.board (lib/live/rules.ts).

type Tab = "overview" | "tasks";

const BAR_STATUSES = TASK_STATUSES.filter((status) => status !== "CANCELED");
const BAR_COLOURS: Record<string, string> = {
  BACKLOG: "bg-border",
  TODO: "bg-text-muted",
  IN_PROGRESS: "bg-on-status-proposal",
  IN_REVIEW: "bg-live",
  DONE: "bg-brand-action",
};

function ProgressByStatus({ project }: { project: ProjectDetail }) {
  const total = BAR_STATUSES.reduce((sum, status) => sum + project.byStatus[status], 0);
  return <div className="flex flex-col gap-3">
    <div className="flex h-2 overflow-hidden bg-surface-active" aria-hidden="true">
      {total ? BAR_STATUSES.map((status) => project.byStatus[status]
        ? <span key={status} className={`${BAR_COLOURS[status]} h-full`} style={{ width: `${(project.byStatus[status] / total) * 100}%` }} />
        : null) : null}
    </div>
    <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
      {TASK_STATUSES.map((status) => <div key={status} className="flex items-center justify-between gap-2">
        <dt className="flex items-center gap-2 text-text-secondary">
          <span aria-hidden="true" className={`size-2 ${status === "CANCELED" ? "border border-border" : BAR_COLOURS[status]}`} />{STATUS_LABELS[status]}
        </dt>
        <dd className="m-0 tabular-nums text-text-primary">{project.byStatus[status]}</dd>
      </div>)}
    </dl>
  </div>;
}

function UnlinkDialog({ workspaceId, project, decision, onClose }: { workspaceId: string; project: ProjectDetail; decision: ProjectDetail["decisions"][number]; onClose: () => void }) {
  const utils = trpc.useUtils();
  const setDecisions = trpc.project.setDecisions.useMutation({
    onSuccess: () => {
      void utils.project.get.invalidate({ workspaceId, projectId: project.id });
      void utils.project.list.invalidate({ workspaceId });
    },
  });
  return <ActionModal title="Remove this decision from the project?" description={<>“{decision.question}” stays as it is, and so do its tasks. {project.name} no longer says it serves it.</>}
    confirmLabel="Remove decision" busyLabel="Removing…" danger busy={setDecisions.isPending} error={setDecisions.error?.message} onClose={onClose}
    onConfirm={() => setDecisions.mutate({ workspaceId, projectId: project.id, decisionIds: project.decisions.filter((item) => item.id !== decision.id).map((item) => item.id) }, { onSuccess: onClose })} />;
}

function ProjectView({ workspaceId, project }: { workspaceId: string; project: ProjectDetail }) {
  const id = useId();
  const router = useRouter();
  const utils = trpc.useUtils();
  const [tab, setTab] = useState<Tab>("overview");
  const [group, setGroup] = useState<BoardGroup>("status");
  const [showCanceled, setShowCanceled] = useState(false);
  const [editing, setEditing] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [creatingTask, setCreatingTask] = useState(false);
  const [unlinking, setUnlinking] = useState<ProjectDetail["decisions"][number] | null>(null);
  const { copyLink, notice } = useCopyLink();
  const chipOf = (decisionId: string) => project.decisionChips.find((candidate) => candidate.decisionId === decisionId) ?? null;
  const [statusError, setStatusError] = useState<string | null>(null);
  const update = trpc.project.update.useMutation({
    onSuccess: () => { setStatusError(null); void utils.project.list.invalidate({ workspaceId }); },
    onError: (failure) => setStatusError(failure.message),
  });
  const remove = trpc.project.delete.useMutation({
    onSuccess: () => {
      void utils.project.list.invalidate({ workspaceId });
      router.push(`/workspace/${workspaceId}/projects`);
    },
  });
  const openTaskForm = useCallback(() => setCreatingTask(true), []);
  useCreateTaskShortcut(openTaskForm, tab === "tasks" && !editing && !completing && !deleting);

  // FR-34: a project that serves exactly one decision fills it in.
  const taskDefaults = { projectId: project.id, ...(project.decisions.length === 1 ? { decisionId: project.decisions[0]!.id } : {}) };
  const target = formatDay(project.targetDate);
  const late = isLate(project);
  const percent = progressPercent(project.progress);
  const taskCount = TASK_STATUSES.reduce((sum, status) => sum + project.byStatus[status], 0);

  const changeStatus = (status: ProjectStatusValue) => {
    if (status === project.status) return;
    if (status === "COMPLETED") { setCompleting(true); return; }
    update.mutate({ workspaceId, projectId: project.id, status });
  };

  return <div className="w-full min-w-0 max-w-none pb-12">
    <nav aria-label="Breadcrumb" className="mb-3 text-sm text-text-muted">
      <Link href={`/workspace/${workspaceId}/projects`} className="inline-flex min-h-6 items-center gap-1 text-brand-link underline-offset-4 hover:underline"><ChevronLeft size={14} aria-hidden="true" />Projects</Link>
    </nav>
    <header className="canopy-rise flex flex-wrap items-start gap-x-6 gap-y-4 border-b border-border pb-7">
      <div className="min-w-0 flex-[1_1_20rem]">
        <p className="type-canopy-label m-0">Project</p>
        <h1 className="type-canopy-title mt-2 text-[2.125rem] wrap-anywhere sm:text-[2.875rem]">{project.icon ? <span aria-hidden="true" className="mr-3">{project.icon}</span> : null}{project.name}</h1>
        <div className={`mt-3 text-sm text-text-muted ${metaLine}`}>
          <StatusPill tone={PROJECT_STATUS_TONES[project.status]}>{PROJECT_STATUS_LABELS[project.status]}</StatusPill>
          <span className="inline-flex items-center gap-1.5">
            {project.lead ? <><UserAvatar name={project.lead.label} photo={project.lead.avatarKey} className="size-6" /><span><span className="sr-only">Lead: </span>{project.lead.label}</span></> : "No lead"}
          </span>
          <span className={`${metaDot} inline-flex items-center gap-1 ${late ? "font-medium text-danger" : ""}`}><CalendarDays size={13} aria-hidden="true" />{target ? <>{late ? "Was due" : "Target"} {target}</> : "No target date"}</span>
          <span className={metaDot}>{progressLabel(project.progress)}</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={`${id}-status`} className="sr-only">Project status</label>
        <select id={`${id}-status`} value={project.status} disabled={update.isPending} onChange={(event) => changeStatus(event.target.value as ProjectStatusValue)} className={`${fieldClasses} !w-auto min-w-32`}>
          {(Object.keys(PROJECT_STATUS_LABELS) as ProjectStatusValue[]).map((status) => <option key={status} value={status}>{PROJECT_STATUS_LABELS[status]}</option>)}
        </select>
        {project.status !== "COMPLETED" ? <Button icon={<CheckCircle2 size={15} aria-hidden="true" />} onClick={() => setCompleting(true)}>Complete</Button> : null}
        <Button icon={<Pencil size={14} aria-hidden="true" />} onClick={() => setEditing(true)}>Edit</Button>
        {project.viewer.canDelete ? <Button variant="ghost" icon={<Trash2 size={14} aria-hidden="true" />} onClick={() => setDeleting(true)}>Delete</Button> : null}
      </div>
    </header>
    {statusError ? <p role="alert" className="mt-4 text-sm text-danger">{statusError}</p> : null}

    <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
      <SegmentedControl<Tab> label="Project sections" value={tab} onChange={setTab} options={[{ value: "overview", label: "Overview" }, { value: "tasks", label: "Tasks", count: taskCount }]} />
      {tab === "tasks" ? <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm text-text-secondary">Group by
          <select value={group} onChange={(event) => setGroup(event.target.value as BoardGroup)} className={`${fieldClasses} !w-auto`}>
            <option value="status">Status</option>
            <option value="assignee">Assignee</option>
            <option value="priority">Priority</option>
          </select>
        </label>
        <label className="flex min-h-9 items-center gap-2 text-sm text-text-secondary">
          <input type="checkbox" checked={showCanceled} onChange={(event) => setShowCanceled(event.target.checked)} className="size-4 accent-[var(--brand-action)]" />Show canceled
        </label>
        <Button variant="primary" icon={<Plus size={15} aria-hidden="true" />} onClick={openTaskForm}>New task</Button>
      </div> : null}
    </div>

    {tab === "overview" ? <div className="mt-8 flex min-w-0 flex-col gap-8 min-[1100px]:flex-row min-[1100px]:items-start">
      <div className="flex min-w-0 flex-1 flex-col gap-12 min-[1100px]:pr-10">
        <section aria-labelledby={`${id}-about`}>
          <h2 id={`${id}-about`} className="type-section-title m-0">About</h2>
          {project.description.trim()
            ? <Markdown text={project.description} className="mt-3 max-w-[47.5rem] text-base leading-7 text-text-primary" />
            : <p className="m-0 mt-3 text-text-secondary">No description yet. <button type="button" onClick={() => setEditing(true)} className="text-brand-link underline-offset-4 hover:underline">Add one</button></p>}
        </section>
        <section aria-labelledby={`${id}-decisions`}>
          <h2 id={`${id}-decisions`} className="type-section-title m-0">Decisions served</h2>
          {project.decisions.length ? <div className="mt-3"><DataTable
            label="Decisions served"
            rows={project.decisions}
            rowKey={(decision) => decision.id}
            rowName={(decision) => decision.question}
            button={(decision) => ({ key: "open", label: "Open", icon: ArrowUpRight, href: `/workspace/${workspaceId}/decisions/${decision.id}` })}
            actions={(decision) => [
              { key: "copy", label: "Copy link", icon: Link2, onSelect: () => void copyLink(`/workspace/${workspaceId}/decisions/${decision.id}`) },
              { key: "remove", label: "Remove from project", icon: X, danger: true, onSelect: () => setUnlinking(decision) },
            ]}
            columns={[
              { key: "decision", header: "Decision", cell: (decision) => <span className="flex min-w-0 items-center gap-2">
                {decision.number ? <span className="shrink-0 tabular-nums text-text-muted">D{decision.number}</span> : null}
                <Link href={`/workspace/${workspaceId}/decisions/${decision.id}`} className="min-w-0 truncate font-semibold text-text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring">{decision.question}</Link>
              </span> },
              { key: "delivery", header: "Delivery", width: "w-28", from: "sm", cell: (decision) => <DeliveryChip workspaceId={workspaceId} decisionId={decision.id} chip={chipOf(decision.id)} /> },
              { key: "tasks", header: "Tasks done", width: "w-28", from: "lg", cell: (decision) => { const chip = chipOf(decision.id); return chip ? `${chip.done} of ${chip.total - chip.canceled}` : ""; } },
            ]}
          /></div> : <p className="m-0 mt-3 text-text-secondary">This project doesn&apos;t name the decisions it serves. <button type="button" onClick={() => setEditing(true)} className="text-brand-link underline-offset-4 hover:underline">Link decisions</button></p>}
        </section>
      </div>
      <ContextPanel label="Project details">
        <section aria-labelledby={`${id}-progress`}>
          <h2 id={`${id}-progress`} className="type-card-title m-0">Progress</h2>
          <p className="m-0 mt-3 flex items-baseline justify-between text-sm"><span className="text-text-secondary">{progressLabel(project.progress)}</span><span className="tabular-nums text-text-primary">{percent}%</span></p>
          <div className="mt-3"><ProgressByStatus project={project} /></div>
          {project.overdue ? <p className="m-0 mt-3 text-sm font-medium text-danger">{project.overdue} {project.overdue === 1 ? "task is" : "tasks are"} overdue</p> : null}
        </section>
        <section aria-labelledby={`${id}-facts`}>
          <h2 id={`${id}-facts`} className="type-card-title m-0">Details</h2>
          <dl className="m-0 mt-3 flex flex-col gap-2 text-sm">
            <div className="flex justify-between gap-3"><dt className="text-text-secondary">Created by</dt><dd className="m-0 text-right text-text-primary">{project.createdBy.label}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-text-secondary">Started</dt><dd className="m-0 text-right text-text-primary">{formatDay(project.startedAt) ?? "Not yet"}</dd></div>
            {project.completedAt ? <div className="flex justify-between gap-3"><dt className="text-text-secondary">Completed</dt><dd className="m-0 text-right text-text-primary">{formatDay(project.completedAt)}</dd></div> : null}
          </dl>
        </section>
      </ContextPanel>
    </div> : <div className="mt-5 min-w-0">
      <Board workspaceId={workspaceId} filters={{ project: project.id }} group={group} showCanceled={showCanceled} newTaskDefaults={taskDefaults} label={`${project.name} board`} />
    </div>}

    {notice}
    {unlinking ? <UnlinkDialog workspaceId={workspaceId} project={project} decision={unlinking} onClose={() => setUnlinking(null)} /> : null}
    {editing ? <ProjectForm workspaceId={workspaceId} project={project} onClose={() => setEditing(false)} /> : null}
    {completing ? <CompleteProjectDialog workspaceId={workspaceId} project={project} onClose={() => setCompleting(false)} /> : null}
    {creatingTask ? <TaskForm workspaceId={workspaceId} open onClose={() => setCreatingTask(false)} defaults={taskDefaults} /> : null}
    {deleting ? <Modal title="Delete project" description={`Delete ${project.name}? Its ${taskCount} ${taskCount === 1 ? "task stays" : "tasks stay"}, with no project, and each task's history says so.`} onClose={() => setDeleting(false)} busy={remove.isPending}>
      {remove.error ? <p role="alert" className="m-0 mb-4 text-sm text-danger">{remove.error.message}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={() => setDeleting(false)} disabled={remove.isPending}>Cancel</Button>
        <Button variant="danger" onClick={() => remove.mutate({ workspaceId, projectId: project.id })} disabled={remove.isPending}>{remove.isPending ? "Deleting…" : "Delete project"}</Button>
      </div>
    </Modal> : null}
  </div>;
}

export function ProjectPage({ workspaceId, projectId }: { workspaceId: string; projectId: string }) {
  const project = trpc.project.get.useQuery({ workspaceId, projectId }, { retry: false, staleTime: 10_000 });
  const code = project.error?.data?.code;
  // Deleted while open (live): say so instead of showing stale data.
  if (project.data && code !== "NOT_FOUND") return <ProjectView key={project.data.id} workspaceId={workspaceId} project={project.data} />;
  return <div className="w-full min-w-0 max-w-none py-6">
    {!project.error ? <LoadingState label="Loading project…" />
      : code === "NOT_FOUND" ? <div className="flex flex-col items-start gap-3">
        <EmptyState title={project.data ? "This project was deleted" : "Project not found"} description={project.data ? "Its tasks are still in the workspace, with no project." : "It may have been deleted, or it belongs to a workspace you are not in."} />
        <Link href={`/workspace/${workspaceId}/projects`} className="text-sm text-brand-link underline-offset-4 hover:underline">All projects</Link>
      </div>
        : <ErrorState title="The project didn't load" description={project.error.message} onRetry={() => void project.refetch()} retrying={project.isFetching} />}
  </div>;
}
