"use client";

import { ArrowUpRight, CalendarDays, CircleDot, FolderKanban, Gauge, Link2, Pencil, Repeat, Scale, SignalHigh, Trash2, UserRound, UsersRound } from "lucide-react";
import { useState, type ReactNode } from "react";

import { TASK_ESTIMATES, TASK_TITLE_MAX, TASK_PRIORITIES, TASK_STATUSES, type TaskDetail, type TaskEstimate, type TaskListItem, type TaskPriorityValue, type TaskStatusValue } from "@repo/validators/task";
import { ActionModal } from "@/components/common/ActionModal";
import { Modal } from "@/components/common/Modal";
import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import type { RowAction } from "@/components/ui/RowMenu";
import { cycleOptions } from "@/components/work/cycles/CycleField";
import { useCycleList } from "@/components/work/cycles/useCycles";
import { DayField, SelectField, TextField, type SelectOption } from "@/components/work/RowFields";
import { useCopyLink } from "@/components/work/useCopyLink";
import { taskError, useMemberOptions, useTaskActions } from "@/hooks/useTask";
import { useTeams } from "@/hooks/useTeams";
import { trpc } from "@/lib/trpc/api-client";
import { PRIORITY_LABELS, STATUS_LABELS } from "@/lib/work/labels";

import { DecisionPicker } from "./DecisionPicker";
import { estimateLabel } from "./EstimateMenu";

// Everything a person can do to a task from any list or board (docs/
// DESIGN_SYSTEM.md, "Lists of items"): the same menu on the Tasks page, My
// tasks, a cycle, a decision's Delivery and every board card, each change in
// its own dialog, saved through task.update like the task page's fields.

/** What every list knows about a task. The dialogs read the rest when they open. */
export type ActionTask = Pick<TaskListItem, "workspaceId" | "id" | "key" | "title" | "status" | "priority">;

type Kind = "rename" | "status" | "priority" | "assignee" | "due" | "estimate" | "project" | "cycle" | "decision" | "team" | "delete";

export const taskHref = (task: Pick<TaskListItem, "workspaceId" | "key">) => `/workspace/${task.workspaceId}/tasks/${encodeURIComponent(task.key)}`;
/** A task's name in its row's buttons: "Actions for COM-42 Add the index". */
export const taskName = (task: Pick<TaskListItem, "key" | "title">) => `${task.key} ${task.title}`;

const NONE = "";
const MENU: { kind: Kind; label: string; icon: RowAction["icon"] }[] = [
  { kind: "rename", label: "Rename", icon: Pencil },
  { kind: "status", label: "Change status", icon: CircleDot },
  { kind: "priority", label: "Change priority", icon: SignalHigh },
  { kind: "assignee", label: "Change assignee", icon: UserRound },
  { kind: "due", label: "Change due date", icon: CalendarDays },
  { kind: "estimate", label: "Change estimate", icon: Gauge },
  { kind: "project", label: "Move to a project", icon: FolderKanban },
  { kind: "cycle", label: "Move to a cycle", icon: Repeat },
  { kind: "decision", label: "Change decision", icon: Scale },
  { kind: "team", label: "Change team", icon: UsersRound },
];

export function useTaskMenu() {
  const [dialog, setDialog] = useState<{ kind: Kind; task: ActionTask } | null>(null);
  const { copyLink, notice } = useCopyLink();
  const open = (kind: Kind, task: ActionTask) => setDialog({ kind, task });
  return {
    open,
    /** The most used action, for a table's `button`. */
    openTask: (task: ActionTask): RowAction => ({ key: "open", label: "Open", icon: ArrowUpRight, href: taskHref(task) }),
    actions: (task: ActionTask): RowAction[] => [
      ...MENU.map(({ kind, label, icon }) => ({ key: kind, label, icon, onSelect: () => open(kind, task) })),
      { key: "copy", label: "Copy link", icon: Link2, onSelect: () => void copyLink(taskHref(task)) },
      { key: "delete", label: "Delete", icon: Trash2, danger: true, onSelect: () => open("delete", task) },
    ],
    /** Put once on the page, outside the list. */
    dialogs: <>{notice}{dialog ? <TaskDialog key={`${dialog.kind}-${dialog.task.id}`} kind={dialog.kind} task={dialog.task} onClose={() => setDialog(null)} /> : null}</>,
  };
}

type DialogProps = { task: ActionTask; onClose: () => void };
type Changes = Omit<Parameters<ReturnType<typeof useTaskActions>["update"]["mutate"]>[0], "workspaceId" | "taskId">;

function TaskDialog({ kind, task, onClose }: DialogProps & { kind: Kind }) {
  switch (kind) {
    case "status": return <StatusDialog task={task} onClose={onClose} />;
    case "priority": return <PriorityDialog task={task} onClose={onClose} />;
    default: return <WithDetail kind={kind} task={task} onClose={onClose} />;
  }
}

// One change to a task: saved on confirm, open with the reason if it fails.
function ChangeDialog({ task, title, changes, disabled, onClose, children }: DialogProps & { title: string; changes: () => Changes; disabled?: boolean; children: ReactNode }) {
  const { update } = useTaskActions(task.workspaceId);
  return <ActionModal title={title} description={taskName(task)} confirmLabel="Save" busy={update.isPending} disabled={disabled}
    error={taskError(update.error, "That change didn't save. Please try again.")} onClose={onClose}
    onConfirm={() => update.mutate({ workspaceId: task.workspaceId, taskId: task.id, ...changes() }, { onSuccess: onClose })}>
    {children}
  </ActionModal>;
}

function StatusDialog({ task, onClose }: DialogProps) {
  const [status, setStatus] = useState<string>(task.status);
  return <ChangeDialog task={task} title="Change status" changes={() => ({ status: status as TaskStatusValue })} onClose={onClose}>
    <SelectField label="Status" value={status} onChange={setStatus} options={TASK_STATUSES.map((value) => ({ value, label: STATUS_LABELS[value] }))} />
  </ChangeDialog>;
}

function PriorityDialog({ task, onClose }: DialogProps) {
  const [priority, setPriority] = useState<string>(task.priority);
  return <ChangeDialog task={task} title="Change priority" changes={() => ({ priority: priority as TaskPriorityValue })} onClose={onClose}>
    <SelectField label="Priority" value={priority} onChange={setPriority} options={TASK_PRIORITIES.map((value) => ({ value, label: PRIORITY_LABELS[value] }))} />
  </ChangeDialog>;
}

const DETAIL_TITLES: Record<Exclude<Kind, "status" | "priority">, string> = {
  rename: "Rename task", assignee: "Change assignee", due: "Change due date", estimate: "Change estimate", project: "Move to a project",
  cycle: "Move to a cycle", decision: "Change decision", team: "Change team", delete: "Delete task",
};

// Lists carry only part of a task, and who may delete it is the task's own
// answer, so these dialogs read the task as it is now before they start.
function WithDetail({ kind, task, onClose }: DialogProps & { kind: Exclude<Kind, "status" | "priority"> }) {
  const query = trpc.task.get.useQuery({ workspaceId: task.workspaceId, taskId: task.id }, { retry: false });
  // The dialog keeps what it opened with, so a teammate's change never replaces a choice being made.
  const [detail, setDetail] = useState<TaskDetail | null>(null);
  if (!detail && query.data && !query.isFetching) setDetail(query.data);
  if (!detail) {
    return <Modal title={DETAIL_TITLES[kind]} description={taskName(task)} onClose={onClose}>
      {query.error
        ? <ErrorState title="Could not load this task" description={taskError(query.error, "Please try again in a moment.") ?? undefined} onRetry={() => void query.refetch()} retrying={query.isFetching} />
        : <LoadingState label="Loading the task…" />}
    </Modal>;
  }
  const props = { task, detail, onClose };
  switch (kind) {
    case "rename": return <RenameDialog {...props} />;
    case "assignee": return <AssigneeDialog {...props} />;
    case "due": return <DueDialog {...props} />;
    case "estimate": return <EstimateDialog {...props} />;
    case "project": return <ProjectDialog {...props} />;
    case "cycle": return <CycleDialog {...props} />;
    case "decision": return <DecisionDialog {...props} />;
    case "team": return <TeamDialog {...props} />;
    case "delete": return <DeleteDialog {...props} />;
  }
}

type DetailProps = DialogProps & { detail: TaskDetail };

function RenameDialog({ task, detail, onClose }: DetailProps) {
  const [title, setTitle] = useState(detail.title);
  return <ChangeDialog task={task} title={DETAIL_TITLES.rename} disabled={!title.trim()} changes={() => ({ title: title.trim(), expectedUpdatedAt: new Date(detail.updatedAt) })} onClose={onClose}>
    <TextField label="Title" value={title} onChange={setTitle} maxLength={TASK_TITLE_MAX} />
  </ChangeDialog>;
}

function AssigneeDialog({ task, detail, onClose }: DetailProps) {
  const members = useMemberOptions(task.workspaceId);
  const [assigneeId, setAssigneeId] = useState(detail.assignee?.id ?? NONE);
  const people = (members.data?.items ?? []).map((member) => ({ value: member.userId, label: member.user.name?.trim() || member.user.username })).sort((a, b) => a.label.localeCompare(b.label));
  return <ChangeDialog task={task} title={DETAIL_TITLES.assignee} changes={() => ({ assigneeId: assigneeId || null })} onClose={onClose}>
    <SelectField label="Assignee" value={assigneeId} onChange={setAssigneeId} options={withCurrent([{ value: NONE, label: "No one" }, ...people], detail.assignee?.id, detail.assignee?.label ?? "A member")} />
  </ChangeDialog>;
}

function DueDialog({ task, detail, onClose }: DetailProps) {
  const [day, setDay] = useState(detail.dueOn ? new Date(detail.dueOn).toISOString().slice(0, 10) : "");
  return <ChangeDialog task={task} title={DETAIL_TITLES.due} changes={() => ({ dueOn: day || null })} onClose={onClose}>
    <DayField label="Due date" value={day} onChange={setDay} clearLabel="No due date" />
  </ChangeDialog>;
}

function EstimateDialog({ task, detail, onClose }: DetailProps) {
  const [estimate, setEstimate] = useState(detail.estimate ? String(detail.estimate) : NONE);
  return <ChangeDialog task={task} title={DETAIL_TITLES.estimate} changes={() => ({ estimate: estimate ? Number(estimate) as TaskEstimate : null })} onClose={onClose}>
    <SelectField label="Estimate" value={estimate} onChange={setEstimate} options={[{ value: NONE, label: "No estimate" }, ...TASK_ESTIMATES.map((points) => ({ value: String(points), label: estimateLabel(points) }))]} />
  </ChangeDialog>;
}

function ProjectDialog({ task, detail, onClose }: DetailProps) {
  const projects = trpc.project.list.useQuery({ workspaceId: task.workspaceId }, { staleTime: 30_000 });
  const [projectId, setProjectId] = useState(detail.project?.id ?? NONE);
  const open = (projects.data ?? []).filter((project) => project.status !== "COMPLETED" && project.status !== "CANCELED");
  return <ChangeDialog task={task} title={DETAIL_TITLES.project} changes={() => ({ projectId: projectId || null })} onClose={onClose}>
    <SelectField label="Project" value={projectId} onChange={setProjectId} hint={projects.data && !open.length ? "No open projects in this workspace yet." : undefined}
      options={withCurrent([{ value: NONE, label: "No project" }, ...open.map((project) => ({ value: project.id, label: `${project.icon ? `${project.icon} ` : ""}${project.name}` }))], detail.project?.id, detail.project?.name ?? "A project")} />
  </ChangeDialog>;
}

function CycleDialog({ task, detail, onClose }: DetailProps) {
  const cycles = useCycleList(task.workspaceId);
  const [cycleId, setCycleId] = useState(detail.cycle?.id ?? NONE);
  const off = cycles.data ? !cycles.data.enabled : false;
  const options = cycles.data ? cycleOptions(cycles.data, detail.cycle?.id ?? null).map((option) => ({ value: option.id, label: option.label, disabled: option.disabled })) : [];
  return <ChangeDialog task={task} title={DETAIL_TITLES.cycle} disabled={!cycles.data || off} changes={() => ({ cycleId: cycleId || null })} onClose={onClose}>
    <SelectField label="Cycle" value={cycleId} onChange={setCycleId} disabled={!cycles.data || off} options={[{ value: NONE, label: "No cycle" }, ...options]}
      hint={off ? "Cycles are off. A manager can turn them on in workspace settings." : undefined} />
  </ChangeDialog>;
}

function DecisionDialog({ task, detail, onClose }: DetailProps) {
  const [decisionId, setDecisionId] = useState(detail.decision?.id ?? null);
  return <ChangeDialog task={task} title={DETAIL_TITLES.decision} changes={() => ({ decisionId })} onClose={onClose}>
    <p className="m-0 mb-1.5 text-sm font-semibold text-text-primary">Which decision does this serve?</p>
    {/* Room for the picker's list inside the dialog. */}
    <div className="min-h-80"><DecisionPicker workspaceId={task.workspaceId} value={decisionId} onChange={setDecisionId} variant="chip" /></div>
  </ChangeDialog>;
}

function TeamDialog({ task, detail, onClose }: DetailProps) {
  const teams = useTeams(task.workspaceId);
  const [teamId, setTeamId] = useState(detail.teamId ?? NONE);
  const options = (teams.data ?? []).map((team) => ({ value: team.id, label: team.name }));
  return <ChangeDialog task={task} title={DETAIL_TITLES.team} changes={() => ({ teamId: teamId || null })} onClose={onClose}>
    <SelectField label="Team" value={teamId} onChange={setTeamId} hint={teams.data && !options.length ? "No teams in this workspace yet." : undefined}
      options={withCurrent([{ value: NONE, label: "No team" }, ...options], detail.teamId, "An archived team")} />
  </ChangeDialog>;
}

function DeleteDialog({ task, detail, onClose }: DetailProps) {
  const { remove } = useTaskActions(task.workspaceId);
  if (!detail.viewer.canDelete) {
    return <Modal title="You can't delete this task" description={<>Only its creator, {detail.createdBy.label}, or a workspace owner or admin can delete {task.key}. You can cancel it instead: change its status to Canceled.</>} onClose={onClose}>
      <div className="flex justify-end border-t border-border pt-4"><Button onClick={onClose}>Close</Button></div>
    </Modal>;
  }
  return <ActionModal title={`Delete ${task.key}?`} description={<>“{detail.title}”, its comments, history and links are removed. Its number is not reused.</>}
    confirmLabel={`Delete ${task.key}`} busyLabel="Deleting…" danger busy={remove.isPending}
    error={taskError(remove.error, "Could not delete this task. Try again.")} onClose={onClose}
    onConfirm={() => remove.mutate({ workspaceId: task.workspaceId, taskId: task.id }, { onSuccess: onClose })} />;
}

// Keeps a value that can no longer be chosen (a former member, a finished project).
function withCurrent(options: SelectOption[], id: string | null | undefined, label: string): SelectOption[] {
  return id && !options.some((option) => option.value === id) ? [...options, { value: id, label }] : options;
}
