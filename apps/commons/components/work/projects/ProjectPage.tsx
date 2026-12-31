"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarDays, CheckCircle2, ChevronLeft, FolderKanban, Pencil, Plus, Scale, Trash2 } from "lucide-react";
import { useCallback, useId, useState } from "react";

import type { ProjectDetail, ProjectStatusValue } from "@repo/validators/project";
import { TASK_STATUSES, type BoardGroup } from "@repo/validators/task";
import { Markdown } from "@/components/common/Markdown";
import { Modal } from "@/components/common/Modal";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { UserAvatar } from "@/components/common/UserAvatar";
import { Button } from "@/components/ui/Button";
import { Card, ContextPanel, SectionLabel, StatusPill } from "@/components/ui/Canopy";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Board } from "@/components/work/board/Board";
import { DeliveryChip } from "@/components/work/delivery/DeliveryChip";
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
  IN_PROGRESS: "bg-status-proposal",
  IN_REVIEW: "bg-status-replaced",
  DONE: "bg-brand-action",
};

function ProgressByStatus({ project }: { project: ProjectDetail }) {
  const total = BAR_STATUSES.reduce((sum, status) => sum + project.byStatus[status], 0);
  return <div className="flex flex-col gap-3">
    <div className="flex h-2 overflow-hidden rounded-full bg-surface-active" aria-hidden="true">
      {total ? BAR_STATUSES.map((status) => project.byStatus[status]
        ? <span key={status} className={`${BAR_COLOURS[status]} h-full`} style={{ width: `${(project.byStatus[status] / total) * 100}%` }} />
        : null) : null}
    </div>
    <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[0.8125rem]">
      {TASK_STATUSES.map((status) => <div key={status} className="flex items-center justify-between gap-2">
        <dt className="flex items-center gap-2 text-text-secondary">
          <span aria-hidden="true" className={`size-2 rounded-full ${status === "CANCELED" ? "border border-border" : BAR_COLOURS[status]}`} />{STATUS_LABELS[status]}
        </dt>
        <dd className="m-0 tabular-nums text-text-primary">{project.byStatus[status]}</dd>
      </div>)}
    </dl>
  </div>;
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
    <nav aria-label="Breadcrumb" className="mb-4 text-xs text-text-muted">
      <Link href={`/workspace/${workspaceId}/projects`} className="inline-flex min-h-6 items-center gap-1 text-brand-link underline-offset-4 hover:underline"><ChevronLeft size={14} aria-hidden="true" />Projects</Link>
    </nav>
    <header className="canopy-rise flex flex-wrap items-start gap-x-6 gap-y-4 border-b border-border-subtle pb-7">
      <span aria-hidden="true" className="grid size-14 shrink-0 place-items-center rounded-2xl border border-border-subtle bg-surface text-3xl shadow-card">
        {project.icon ?? <FolderKanban size={24} className="text-text-muted" />}
      </span>
      <div className="min-w-0 flex-[1_1_20rem]">
        <p className="type-canopy-label m-0 text-xs tracking-[0.06em]">Project</p>
        <h1 className="type-canopy-title mt-1 text-[2.1rem] wrap-anywhere sm:text-[2.6rem]">{project.name}</h1>
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-[0.8125rem] text-text-muted">
          <StatusPill tone={PROJECT_STATUS_TONES[project.status]}>{PROJECT_STATUS_LABELS[project.status]}</StatusPill>
          <span className="inline-flex items-center gap-1.5">
            {project.lead ? <><UserAvatar name={project.lead.label} photo={project.lead.avatarKey} className="size-5 text-[9px]" /><span><span className="sr-only">Lead: </span>{project.lead.label}</span></> : "No lead"}
          </span>
          <span aria-hidden="true">·</span>
          <span className={`inline-flex items-center gap-1 ${late ? "font-medium text-danger" : ""}`}><CalendarDays size={13} aria-hidden="true" />{target ? <>{late ? "Was due" : "Target"} {target}</> : "No target date"}</span>
          <span aria-hidden="true">·</span>
          <span>{progressLabel(project.progress)}</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={`${id}-status`} className="sr-only">Project status</label>
        <select id={`${id}-status`} value={project.status} disabled={update.isPending} onChange={(event) => changeStatus(event.target.value as ProjectStatusValue)} className={`${fieldClasses} w-auto min-w-32`}>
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
        <label className="flex items-center gap-2 text-xs text-text-secondary">Group by
          <select value={group} onChange={(event) => setGroup(event.target.value as BoardGroup)} className={`${fieldClasses} w-auto`}>
            <option value="status">Status</option>
            <option value="assignee">Assignee</option>
            <option value="priority">Priority</option>
          </select>
        </label>
        <label className="flex min-h-9 items-center gap-2 text-xs text-text-secondary">
          <input type="checkbox" checked={showCanceled} onChange={(event) => setShowCanceled(event.target.checked)} className="size-4 accent-[var(--brand-action)]" />Show canceled
        </label>
        <Button variant="primary" icon={<Plus size={15} aria-hidden="true" />} onClick={openTaskForm}>New task</Button>
      </div> : null}
    </div>

    {tab === "overview" ? <div className="mt-6 flex min-w-0 flex-col gap-8 min-[1100px]:flex-row min-[1100px]:items-start">
      <div className="flex min-w-0 flex-1 flex-col gap-8">
        <section aria-labelledby={`${id}-about`}>
          <SectionLabel id={`${id}-about`}>About</SectionLabel>
          {project.description.trim()
            ? <Markdown text={project.description} className="mt-3 max-w-[47.5rem] text-[0.9375rem] leading-7 text-text-primary" />
            : <p className="mt-3 text-sm text-text-muted">No description yet. <button type="button" onClick={() => setEditing(true)} className="text-brand-link underline-offset-4 hover:underline">Add one</button></p>}
        </section>
        <section aria-labelledby={`${id}-decisions`}>
          <SectionLabel id={`${id}-decisions`}>Decisions served</SectionLabel>
          {project.decisions.length ? <ul className="m-0 mt-3 flex list-none flex-col gap-2 p-0">
            {project.decisions.map((decision) => {
              const chip = project.decisionChips.find((candidate) => candidate.decisionId === decision.id) ?? null;
              return <li key={decision.id}>
                <Card className="flex min-w-0 flex-wrap items-center gap-3 px-4 py-3">
                  <Scale size={15} aria-hidden="true" className="shrink-0 text-text-muted" />
                  {decision.number ? <span className="shrink-0 font-mono text-xs text-text-muted">D{decision.number}</span> : null}
                  <Link href={`/workspace/${workspaceId}/decisions/${decision.id}`} className="min-w-0 flex-1 break-words text-[0.875rem] font-medium text-text-primary underline-offset-4 hover:underline">{decision.question}</Link>
                  <DeliveryChip workspaceId={workspaceId} decisionId={decision.id} chip={chip} />
                  {chip ? <span className="text-xs tabular-nums text-text-muted">{chip.done} of {chip.total - chip.canceled} done</span> : null}
                </Card>
              </li>;
            })}
          </ul> : <p className="mt-3 text-sm text-text-muted">This project doesn&apos;t name the decisions it serves. <button type="button" onClick={() => setEditing(true)} className="text-brand-link underline-offset-4 hover:underline">Link decisions</button></p>}
        </section>
      </div>
      <ContextPanel label="Project details">
        <section aria-labelledby={`${id}-progress`}>
          <SectionLabel id={`${id}-progress`}>Progress</SectionLabel>
          <p className="m-0 mt-3 flex items-baseline justify-between text-[0.8125rem]"><span className="text-text-secondary">{progressLabel(project.progress)}</span><span className="tabular-nums text-text-primary">{percent}%</span></p>
          <div className="mt-3"><ProgressByStatus project={project} /></div>
          {project.overdue ? <p className="m-0 mt-3 text-[0.8125rem] font-medium text-danger">{project.overdue} {project.overdue === 1 ? "task is" : "tasks are"} overdue</p> : null}
        </section>
        <section aria-labelledby={`${id}-facts`}>
          <SectionLabel id={`${id}-facts`}>Details</SectionLabel>
          <dl className="m-0 mt-3 flex flex-col gap-2 text-[0.8125rem]">
            <div className="flex justify-between gap-3"><dt className="text-text-secondary">Created by</dt><dd className="m-0 text-right text-text-primary">{project.createdBy.label}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-text-secondary">Started</dt><dd className="m-0 text-right text-text-primary">{formatDay(project.startedAt) ?? "Not yet"}</dd></div>
            {project.completedAt ? <div className="flex justify-between gap-3"><dt className="text-text-secondary">Completed</dt><dd className="m-0 text-right text-text-primary">{formatDay(project.completedAt)}</dd></div> : null}
          </dl>
        </section>
      </ContextPanel>
    </div> : <div className="mt-5 min-w-0">
      <Board workspaceId={workspaceId} filters={{ project: project.id }} group={group} showCanceled={showCanceled} newTaskDefaults={taskDefaults} label={`${project.name} board`} />
    </div>}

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
