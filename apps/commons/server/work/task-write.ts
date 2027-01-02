import type { TaskPriorityValue, TaskStatusValue } from "@repo/validators/task";
import { Prisma } from "../../app/generated/prisma/client";

import { formatKey } from "../../lib/work/keys";
import { STARTED_STATUSES } from "../../lib/work/statuses";
import { AppError } from "../errors/app-error";
import { fullMemberWhere } from "../enterprise/membership";
import { TEAM_NOT_AVAILABLE } from "../enterprise/teams";
import { emitLive } from "../live/publish";
import { recordActivity } from "../services/activity.service";
import { activityActor, actorBy, actorLabel, actorRuleId, actorUserId, type WorkActor } from "./actor";
import { recomputeDelivery } from "./delivery";
import { recordWorkEvent } from "./events";
import { mirrorTaskToActionItem } from "./hooks/action-items";

type Tx = Prisma.TransactionClient;

// The one function that changes a task's fields (work TDD, Shared modules;
// FRD FR-3, FR-4, FR-16, FR-23): members (row 2), rules (row 9), GitHub
// (row 7), the cycle sweep (row 6) and members leaving (FR-79) all go
// through it. In the caller's transaction it checks values against the
// workspace, sets the status timestamps, writes one TaskEvent per changed
// field, writes the work events rules react to, recomputes delivery for the
// old and new decision, writes TASK_COMPLETED on entering Done, runs the
// action item mirror hook, and queues the live notices (task.changed for the
// workspace, tasks.mine for the old and new assignee). A change to the
// current value is skipped, so a repeated change writes nothing.

// What applyTaskChanges reads; load the task with it (select).
export const TASK_WRITE_SELECT = {
  id: true, workspaceId: true, number: true, title: true, description: true, status: true, priority: true, estimate: true,
  assigneeId: true, dueOn: true, decisionId: true, projectId: true, cycleId: true, sourceKind: true,
  startedAt: true, completedAt: true, canceledAt: true, updatedAt: true, teamId: true,
} as const satisfies Prisma.TaskSelect;

export type WritableTask = Prisma.TaskGetPayload<{ select: typeof TASK_WRITE_SELECT }>;

export type TaskChanges = {
  title?: string;
  description?: string;
  status?: TaskStatusValue;
  priority?: TaskPriorityValue;
  estimate?: number | null;
  assigneeId?: string | null;
  // 00:00 UTC of the day.
  dueOn?: Date | null;
  decisionId?: string | null;
  projectId?: string | null;
  cycleId?: string | null;
  // Enterprise (H7 FR-12): the owning team.
  teamId?: string | null;
};

export type TaskWriteOptions = {
  // History field for a cycle change: "carried_over" when the sweep rolls a
  // task over (FR-41).
  cycleField?: "cycle" | "carried_over";
  // Unassigned because the member left the workspace (FR-79).
  unassignReason?: "left";
  now?: Date;
};

export type TaskField = keyof TaskChanges;

export type TaskWriteResult = {
  task: WritableTask;
  changed: TaskField[];
  // Delivery changes on the old or new decision.
  delivery: { decisionId: string; change: "delivered" | "cleared" }[];
};

const ESTIMATES = new Set([1, 2, 3, 5, 8]);
const day = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : null);
const sameDay = (a: Date | null, b: Date | null) => day(a) === day(b);
const QUESTION_SNAPSHOT = 200;

// Also used by taskService.create for a new task's fields.
export async function checkValues(tx: Tx, task: Pick<WritableTask, "workspaceId">, changes: TaskChanges) {
  const workspaceId = task.workspaceId;
  if (changes.estimate !== undefined && changes.estimate !== null && !ESTIMATES.has(changes.estimate)) {
    throw new AppError("BAD_REQUEST", "Estimate in points: 1, 2, 3, 5 or 8.");
  }
  if (changes.title !== undefined && (!changes.title.trim() || changes.title.length > 200)) throw new AppError("BAD_REQUEST", "Give the task a title under 200 characters.");
  if (changes.description !== undefined && changes.description.length > 20_000) throw new AppError("BAD_REQUEST", "Keep the description under 20,000 characters.");
  const [assignee, project, cycle, decision, team] = await Promise.all([
    changes.assigneeId ? tx.workspaceMember.findFirst({ where: fullMemberWhere(workspaceId, changes.assigneeId), select: { id: true } }) : null,
    changes.projectId ? tx.project.findFirst({ where: { id: changes.projectId, workspaceId }, select: { id: true } }) : null,
    changes.cycleId ? tx.cycle.findFirst({ where: { id: changes.cycleId, workspaceId }, select: { id: true, completedAt: true } }) : null,
    changes.decisionId ? tx.decision.findFirst({ where: { id: changes.decisionId, workspaceId, deletedAt: null }, select: { id: true } }) : null,
    changes.teamId ? tx.team.findFirst({ where: { id: changes.teamId, workspaceId, archivedAt: null }, select: { id: true } }) : null,
  ]);
  if (changes.assigneeId && !assignee) throw new AppError("BAD_REQUEST", "The assignee must be a member of this workspace.");
  if (changes.projectId && !project) throw new AppError("BAD_REQUEST", "Choose a project of this workspace.");
  if (changes.cycleId && (!cycle || cycle.completedAt)) throw new AppError("BAD_REQUEST", "Choose the current or an upcoming cycle.");
  if (changes.decisionId && !decision) throw new AppError("BAD_REQUEST", "Choose a decision of this workspace.");
  if (changes.teamId && !team) throw new AppError("BAD_REQUEST", TEAM_NOT_AVAILABLE);
}

// Only the fields whose value differs.
export function changedFields(task: WritableTask, changes: TaskChanges): TaskField[] {
  const fields: TaskField[] = [];
  for (const field of Object.keys(changes) as TaskField[]) {
    const next = changes[field];
    if (next === undefined) continue;
    const current = task[field];
    if (field === "dueOn" ? sameDay(current as Date | null, next as Date | null) : current === next) continue;
    fields.push(field);
  }
  return fields;
}

// Status timestamps (FR-4): startedAt the first time it starts; completedAt
// and canceledAt while it is Done or Canceled.
export function statusTimestamps(task: Pick<WritableTask, "status" | "startedAt" | "completedAt" | "canceledAt">, next: TaskStatusValue, now: Date) {
  return {
    startedAt: task.startedAt ?? (STARTED_STATUSES.includes(next) ? now : null),
    completedAt: next === "DONE" ? (task.status === "DONE" ? task.completedAt : now) : null,
    canceledAt: next === "CANCELED" ? (task.status === "CANCELED" ? task.canceledAt : now) : null,
  };
}

async function snapshots(tx: Tx, task: WritableTask, changes: TaskChanges, fields: TaskField[]) {
  const ids = (field: "assigneeId" | "decisionId" | "projectId" | "cycleId" | "teamId") => [task[field], changes[field]].filter((value): value is string => Boolean(value));
  const [users, decisions, projects, cycles, teams] = await Promise.all([
    fields.includes("assigneeId") ? tx.user.findMany({ where: { id: { in: ids("assigneeId") } }, select: { id: true, name: true, username: true } }) : [],
    fields.includes("decisionId") ? tx.decision.findMany({ where: { id: { in: ids("decisionId") } }, select: { id: true, number: true, question: true } }) : [],
    fields.includes("projectId") ? tx.project.findMany({ where: { id: { in: ids("projectId") } }, select: { id: true, name: true } }) : [],
    fields.includes("cycleId") ? tx.cycle.findMany({ where: { id: { in: ids("cycleId") } }, select: { id: true, number: true } }) : [],
    fields.includes("teamId") ? tx.team.findMany({ where: { id: { in: ids("teamId") } }, select: { id: true, handle: true, name: true } }) : [],
  ]);
  const user = new Map(users.map((row) => [row.id, { id: row.id, label: row.name?.trim() || row.username }]));
  const decision = new Map(decisions.map((row) => [row.id, { id: row.id, number: row.number, question: row.question.slice(0, QUESTION_SNAPSHOT) }]));
  const project = new Map(projects.map((row) => [row.id, { id: row.id, name: row.name }]));
  const cycle = new Map(cycles.map((row) => [row.id, { id: row.id, number: row.number }]));
  const team = new Map(teams.map((row) => [row.id, { id: row.id, handle: row.handle, name: row.name }]));
  return (field: TaskField, value: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull => {
    if (value === null || value === undefined) return Prisma.JsonNull;
    switch (field) {
      case "assigneeId": return user.get(value as string) ?? { id: value as string, label: "Former member" };
      case "decisionId": return decision.get(value as string) ?? { id: value as string, number: null, question: "A decision" };
      case "projectId": return project.get(value as string) ?? { id: value as string, name: "A project" };
      case "cycleId": return cycle.get(value as string) ?? { id: value as string, number: null };
      case "teamId": return team.get(value as string) ?? { id: value as string, handle: null, name: "A team" };
      case "dueOn": return day(value as Date) ?? Prisma.JsonNull;
      // Descriptions can be long: history says it changed, not what to.
      case "description": return Prisma.JsonNull;
      default: return value as Prisma.InputJsonValue;
    }
  };
}

const HISTORY_FIELD: Record<TaskField, string> = {
  title: "title", description: "description", status: "status", priority: "priority", estimate: "estimate",
  assigneeId: "assignee", dueOn: "due", decisionId: "decision", projectId: "project", cycleId: "cycle", teamId: "team",
};

export async function applyTaskChanges(tx: Tx, task: WritableTask, changes: TaskChanges, actor: WorkActor, options: TaskWriteOptions = {}): Promise<TaskWriteResult> {
  const fields = changedFields(task, changes);
  if (!fields.length) return { task, changed: [], delivery: [] };
  const pick: TaskChanges = Object.fromEntries(fields.map((field) => [field, changes[field]]));
  await checkValues(tx, task, pick);
  const now = options.now ?? new Date();

  const data: Prisma.TaskUncheckedUpdateInput = { ...pick };
  if (pick.status) Object.assign(data, statusTimestamps(task, pick.status, now));
  if (fields.includes("cycleId")) data.addedToCycleAt = pick.cycleId ? now : null;
  const updated = await tx.task.update({ where: { id: task.id }, data, select: TASK_WRITE_SELECT });

  const value = await snapshots(tx, task, pick, fields);
  const label = actorLabel(actor);
  await tx.taskEvent.createMany({
    data: fields.map((field) => ({
      workspaceId: task.workspaceId,
      taskId: task.id,
      actorId: actorUserId(actor),
      actorLabel: label,
      ruleId: actorRuleId(actor),
      field: field === "cycleId" && options.cycleField === "carried_over" ? "carried_over"
        : field === "assigneeId" && pick.assigneeId === null && options.unassignReason === "left" ? "unassigned_left"
          : HISTORY_FIELD[field],
      fromValue: value(field, task[field]),
      toValue: value(field, pick[field]),
      createdAt: now,
    })),
  });

  const workspace = await tx.workspace.findUnique({ where: { id: task.workspaceId }, select: { taskPrefix: true } });
  const key = formatKey(workspace?.taskPrefix ?? "TASK", task.number);

  // Work events rules react to (FR-4, FR-63).
  if (pick.status) {
    await recordWorkEvent(tx, {
      workspaceId: task.workspaceId, kind: "TASK_STATUS_CHANGED", taskIds: [task.id], decisionId: updated.decisionId, actor,
      payload: { from: task.status, to: pick.status },
    });
    // Entering Done is an activity event; Canceled is history only (FR-4, FR-76).
    if (pick.status === "DONE") {
      await recordActivity(tx, {
        workspaceId: task.workspaceId, ...activityActor(actor), kind: "TASK_COMPLETED", subjectType: "TASK", subjectId: task.id,
        summary: { key, title: updated.title, ...(updated.decisionId ? { decisionId: updated.decisionId } : {}) },
      });
    }
  }
  if (fields.includes("assigneeId") && pick.assigneeId) {
    await recordWorkEvent(tx, {
      workspaceId: task.workspaceId, kind: "TASK_ASSIGNED", taskIds: [task.id], decisionId: updated.decisionId, actor,
      payload: { from: task.assigneeId, to: pick.assigneeId },
    });
  }

  // Delivery of the old and new decision (FR-23).
  const delivery: TaskWriteResult["delivery"] = [];
  if (pick.status || fields.includes("decisionId")) {
    for (const decisionId of new Set([task.decisionId, updated.decisionId].filter((id): id is string => Boolean(id)))) {
      const change = await recomputeDelivery(tx, decisionId, actor);
      if (change) delivery.push({ decisionId, change });
    }
  }

  // H5 slots (task write hooks): work rows fill their own hook's body.
  if (pick.status && task.sourceKind === "ACTION_ITEM") await mirrorTaskToActionItem(tx, updated, { from: task.status, to: pick.status });
  // /H5 slots

  emitTaskChanged(task, updated, actor);
  return { task: updated, changed: fields, delivery };
}

// task.changed for the workspace, once per decision and project the task
// left or joined (so both Delivery sections and project pages refresh), and
// tasks.mine for the old and new assignee. Rules, GitHub and Commons send no
// `by` (FR-70).
export function emitTaskChanged(before: Pick<WritableTask, "id" | "workspaceId" | "decisionId" | "projectId" | "assigneeId">, after: Pick<WritableTask, "id" | "workspaceId" | "decisionId" | "projectId" | "assigneeId"> | null, actor: WorkActor) {
  const by = actorBy(actor);
  const base = { k: "task.changed" as const, w: before.workspaceId, i: before.id, ...by };
  const now = after ?? before;
  emitLive({ ...base, ...(now.decisionId ? { x: now.decisionId } : {}), ...(now.projectId ? { j: now.projectId } : {}) });
  const oldDecision = before.decisionId && before.decisionId !== now.decisionId ? before.decisionId : null;
  const oldProject = before.projectId && before.projectId !== now.projectId ? before.projectId : null;
  if (oldDecision || oldProject) emitLive({ ...base, ...(oldDecision ? { x: oldDecision } : {}), ...(oldProject ? { j: oldProject } : {}) });
  for (const userId of new Set([before.assigneeId, now.assigneeId].filter((id): id is string => Boolean(id)))) {
    emitLive({ k: "tasks.mine", u: userId, ...by });
  }
}
