import type {
  CompleteProjectInput,
  CreateProjectInput,
  ListProjectsInput,
  ProjectDetail,
  ProjectListItem,
  ProjectStatusValue,
  UpdateProjectInput,
} from "@repo/validators/project";
import { TASK_STATUSES, type DeliveryChip, type MemberRef, type TaskStatusValue } from "@repo/validators/task";
import { Prisma, type WorkspaceRole } from "../../app/generated/prisma/client";

import { MAX_PROJECT_DECISIONS, MAX_PROJECTS } from "../../lib/work/limits";
import { OPEN_STATUSES } from "../../lib/work/statuses";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { actorBy, type WorkActor } from "../work/actor";
import { deliveryCounts } from "../work/delivery";
import { applyTaskChanges, TASK_WRITE_SELECT } from "../work/task-write";
import { canDeleteProject, requireWorkMember } from "../work/work.access";
import { memberLabel, recordActivity } from "./activity.service";
import { fullMemberWhere } from "../enterprise/membership";

type Tx = Prisma.TransactionClient;
type Db = Tx;
type MemberActor = Extract<WorkActor, { kind: "member" }>;

// Projects (work FRD, F8, FR-29 to FR-34; TDD, APIs): a group of tasks
// toward one or more decisions, with a lead, a status and a target date.
// Every member reads, creates and edits projects; the creator or a manager
// deletes one. Creating one and changing its status are activity events
// (FR-76: project.changed reaches every tab through the activity notice);
// other edits emit project.changed themselves. Tasks keep their own history
// when a project's completion or deletion changes them (applyTaskChanges, or
// one TaskEvent per task on delete).

const NOT_FOUND = "Project not found.";
export const PROJECTS_LIMIT_MESSAGE = `A workspace can have up to ${MAX_PROJECTS} projects. Complete or delete one to add another.`;

// Projects list Active first, then the plan, then the finished ones (FR-30).
const STATUS_ORDER: ProjectStatusValue[] = ["ACTIVE", "PLANNED", "PAUSED", "COMPLETED", "CANCELED"];

const PROJECT_SELECT = {
  id: true, workspaceId: true, name: true, icon: true, description: true, status: true, leadId: true, targetDate: true,
  startedAt: true, completedAt: true, createdById: true, createdByLabel: true, updatedAt: true,
  lead: { select: { id: true, name: true, username: true, avatarKey: true } },
  decisions: {
    where: { decision: { deletedAt: null } },
    orderBy: { createdAt: "asc" },
    select: { decision: { select: { id: true, number: true, question: true, deliveredAt: true } } },
  },
} as const satisfies Prisma.ProjectSelect;

type ProjectRow = Prisma.ProjectGetPayload<{ select: typeof PROJECT_SELECT }>;

const label = (user: { name: string | null; username: string }) => user.name?.trim() || user.username;
const dateOnly = (value: string | null | undefined) => (value ? new Date(`${value}T00:00:00.000Z`) : value === null ? null : undefined);
const startOfDay = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

function emptyByStatus(): Record<TaskStatusValue, number> {
  return Object.fromEntries(TASK_STATUSES.map((status) => [status, 0])) as Record<TaskStatusValue, number>;
}

// Tasks per status and overdue open tasks for a page of projects: two grouped queries.
async function taskCounts(db: Db, projectIds: string[], now = new Date()) {
  const byProject = new Map(projectIds.map((id) => [id, { byStatus: emptyByStatus(), overdue: 0 }]));
  if (!projectIds.length) return byProject;
  const [statuses, overdue] = await Promise.all([
    db.task.groupBy({ by: ["projectId", "status"], where: { projectId: { in: projectIds } }, _count: { _all: true } }),
    db.task.groupBy({ by: ["projectId"], where: { projectId: { in: projectIds }, status: { in: [...OPEN_STATUSES] }, dueOn: { lt: startOfDay(now) } }, _count: { _all: true } }),
  ]);
  for (const row of statuses) if (row.projectId) byProject.get(row.projectId)!.byStatus[row.status] += row._count._all;
  for (const row of overdue) if (row.projectId) byProject.get(row.projectId)!.overdue = row._count._all;
  return byProject;
}

async function leadRefs(db: Db, workspaceId: string, rows: ProjectRow[]) {
  const ids = [...new Set(rows.map((row) => row.leadId).filter((id): id is string => Boolean(id)))];
  const members = ids.length ? await db.workspaceMember.findMany({ where: { ...fullMemberWhere(workspaceId), userId: { in: ids } }, select: { userId: true } }) : [];
  return new Set(members.map((member) => member.userId));
}

function listItem(row: ProjectRow, counts: { byStatus: Record<TaskStatusValue, number>; overdue: number }, members: Set<string>): ProjectListItem {
  const total = TASK_STATUSES.reduce((sum, status) => sum + counts.byStatus[status], 0) - counts.byStatus.CANCELED;
  const lead: MemberRef | null = row.lead ? { id: row.lead.id, label: label(row.lead), avatarKey: row.lead.avatarKey, member: members.has(row.lead.id) } : null;
  return {
    id: row.id,
    name: row.name,
    icon: row.icon,
    status: row.status,
    lead,
    targetDate: row.targetDate,
    progress: { done: counts.byStatus.DONE, total },
    overdue: counts.overdue,
    decisions: row.decisions.map(({ decision }) => ({ id: decision.id, number: decision.number, question: decision.question })),
    updatedAt: row.updatedAt,
  };
}

async function detail(db: Db, row: ProjectRow, userId: string, role: WorkspaceRole): Promise<ProjectDetail> {
  const decisionIds = row.decisions.map(({ decision }) => decision.id);
  const [counts, members, delivery] = await Promise.all([
    taskCounts(db, [row.id]),
    leadRefs(db, row.workspaceId, [row]),
    deliveryCounts(db, decisionIds),
  ]);
  const projectCounts = counts.get(row.id)!;
  const decisionChips: DeliveryChip[] = row.decisions.map(({ decision }) => {
    const entry = delivery.get(decision.id)!;
    return { decisionId: decision.id, total: entry.total, done: entry.done, canceled: entry.canceled, delivered: Boolean(decision.deliveredAt) };
  });
  return {
    ...listItem(row, projectCounts, members),
    description: row.description,
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    createdBy: { id: row.createdById, label: row.createdByLabel },
    byStatus: projectCounts.byStatus,
    decisionChips,
    viewer: { canEdit: true, canDelete: canDeleteProject(role, row, userId) },
  };
}

async function loadProject(db: Db, workspaceId: string, projectId: string): Promise<ProjectRow> {
  const row = await db.project.findFirst({ where: { id: projectId, workspaceId }, select: PROJECT_SELECT });
  if (!row) throw new AppError("NOT_FOUND", NOT_FOUND);
  return row;
}

// The project row, locked until commit, so edits, completion and deletion
// of one project take turns.
async function lockProject(tx: Tx, workspaceId: string, projectId: string): Promise<ProjectRow> {
  const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Project" WHERE "id" = ${projectId} AND "workspaceId" = ${workspaceId} FOR UPDATE`;
  if (!locked.length) throw new AppError("NOT_FOUND", NOT_FOUND);
  return loadProject(tx, workspaceId, projectId);
}

async function checkLead(db: Db, workspaceId: string, leadId: string | null | undefined) {
  if (!leadId) return;
  const member = await db.workspaceMember.findFirst({ where: fullMemberWhere(workspaceId, leadId), select: { id: true } });
  if (!member) throw new AppError("BAD_REQUEST", "The lead must be a member of this workspace.");
}

async function checkDecisions(db: Db, workspaceId: string, decisionIds: string[]) {
  if (decisionIds.length > MAX_PROJECT_DECISIONS) throw new AppError("BAD_REQUEST", `Up to ${MAX_PROJECT_DECISIONS} decisions.`);
  if (!decisionIds.length) return;
  const found = await db.decision.count({ where: { id: { in: decisionIds }, workspaceId, deletedAt: null } });
  if (found !== new Set(decisionIds).size) throw new AppError("BAD_REQUEST", "Choose decisions of this workspace.");
}

// startedAt on the first Active; completedAt while Completed (FR-32).
function statusDates(row: Pick<ProjectRow, "status" | "startedAt" | "completedAt">, next: ProjectStatusValue, now: Date) {
  return {
    startedAt: row.startedAt ?? (next === "ACTIVE" ? now : null),
    completedAt: next === "COMPLETED" ? (row.status === "COMPLETED" ? row.completedAt : now) : null,
  };
}

async function memberActor(db: Db, userId: string): Promise<MemberActor> {
  return { kind: "member", userId, label: await memberLabel(db, userId) };
}

async function statusChanged(tx: Tx, row: Pick<ProjectRow, "id" | "workspaceId" | "name">, actor: MemberActor, from: ProjectStatusValue, to: ProjectStatusValue) {
  await recordActivity(tx, {
    workspaceId: row.workspaceId, actorUserId: actor.userId, actorLabel: actor.label,
    kind: "PROJECT_UPDATED", subjectType: "PROJECT", subjectId: row.id,
    summary: { name: row.name, from, to },
  });
}

export const projectService = {
  async list(userId: string, input: ListProjectsInput): Promise<ProjectListItem[]> {
    await requireWorkMember(prisma, userId, input.workspaceId);
    const rows = await prisma.project.findMany({
      where: {
        workspaceId: input.workspaceId,
        ...(input.statuses?.length ? { status: { in: input.statuses } } : {}),
        ...(input.leadId ? { leadId: input.leadId === "none" ? null : input.leadId } : {}),
      },
      select: PROJECT_SELECT,
      take: MAX_PROJECTS,
    });
    const [counts, members] = await Promise.all([taskCounts(prisma, rows.map((row) => row.id)), leadRefs(prisma, input.workspaceId, rows)]);
    const time = (date: Date | null) => date?.getTime() ?? Number.POSITIVE_INFINITY;
    return rows
      .sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || time(a.targetDate) - time(b.targetDate) || a.name.localeCompare(b.name))
      .map((row) => listItem(row, counts.get(row.id)!, members));
  },

  async get(userId: string, input: { workspaceId: string; projectId: string }): Promise<ProjectDetail> {
    const role = await requireWorkMember(prisma, userId, input.workspaceId);
    return detail(prisma, await loadProject(prisma, input.workspaceId, input.projectId), userId, role);
  },

  async create(userId: string, input: CreateProjectInput): Promise<{ id: string }> {
    return prisma.$transaction(async (tx) => {
      await requireWorkMember(tx, userId, input.workspaceId);
      // Creations in one workspace take turns, so the limit cannot be raced.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`projects:${input.workspaceId}`}))`;
      if (await tx.project.count({ where: { workspaceId: input.workspaceId } }) >= MAX_PROJECTS) throw new AppError("CONFLICT", PROJECTS_LIMIT_MESSAGE);
      await Promise.all([checkLead(tx, input.workspaceId, input.leadId), checkDecisions(tx, input.workspaceId, input.decisionIds)]);
      const actor = await memberActor(tx, userId);
      const now = new Date();
      const project = await tx.project.create({
        data: {
          workspaceId: input.workspaceId,
          name: input.name.trim(),
          icon: input.icon,
          description: input.description,
          status: input.status,
          leadId: input.leadId,
          targetDate: dateOnly(input.targetDate) ?? null,
          ...statusDates({ status: "PLANNED", startedAt: null, completedAt: null }, input.status, now),
          createdById: userId,
          createdByLabel: actor.label,
          decisions: { create: input.decisionIds.map((decisionId) => ({ decisionId, workspaceId: input.workspaceId })) },
        },
        select: { id: true, name: true },
      });
      await recordActivity(tx, {
        workspaceId: input.workspaceId, actorUserId: userId, actorLabel: actor.label,
        kind: "PROJECT_CREATED", subjectType: "PROJECT", subjectId: project.id, summary: { name: project.name },
      });
      return { id: project.id };
    });
  },

  async update(userId: string, input: UpdateProjectInput): Promise<ProjectDetail> {
    return prisma.$transaction(async (tx) => {
      const role = await requireWorkMember(tx, userId, input.workspaceId);
      const row = await lockProject(tx, input.workspaceId, input.projectId);
      await checkLead(tx, input.workspaceId, input.leadId);
      const actor = await memberActor(tx, userId);
      const data: Prisma.ProjectUncheckedUpdateInput = {};
      if (input.name !== undefined && input.name.trim() !== row.name) data.name = input.name.trim();
      if (input.icon !== undefined && input.icon !== row.icon) data.icon = input.icon;
      if (input.description !== undefined && input.description !== row.description) data.description = input.description;
      if (input.leadId !== undefined && input.leadId !== row.leadId) data.leadId = input.leadId;
      if (input.targetDate !== undefined) {
        const target = dateOnly(input.targetDate) ?? null;
        if (target?.getTime() !== row.targetDate?.getTime()) data.targetDate = target;
      }
      const statusChange = input.status !== undefined && input.status !== row.status ? input.status : null;
      if (statusChange) Object.assign(data, { status: statusChange, ...statusDates(row, statusChange, new Date()) });
      if (!Object.keys(data).length) return detail(tx, row, userId, role);
      await tx.project.update({ where: { id: row.id }, data });
      if (statusChange) await statusChanged(tx, { ...row, name: (data.name as string | undefined) ?? row.name }, actor, row.status, statusChange);
      else emitLive({ k: "project.changed", w: row.workspaceId, j: row.id, ...actorBy(actor) });
      return detail(tx, await loadProject(tx, input.workspaceId, row.id), userId, role);
    });
  },

  async setDecisions(userId: string, input: { workspaceId: string; projectId: string; decisionIds: string[] }): Promise<{ ok: true }> {
    return prisma.$transaction(async (tx) => {
      await requireWorkMember(tx, userId, input.workspaceId);
      const row = await lockProject(tx, input.workspaceId, input.projectId);
      await checkDecisions(tx, input.workspaceId, input.decisionIds);
      const current = new Set(row.decisions.map(({ decision }) => decision.id));
      const next = new Set(input.decisionIds);
      const removed = [...current].filter((id) => !next.has(id));
      const added = [...next].filter((id) => !current.has(id));
      if (!removed.length && !added.length) return { ok: true as const };
      if (removed.length) await tx.projectDecision.deleteMany({ where: { projectId: row.id, decisionId: { in: removed } } });
      if (added.length) await tx.projectDecision.createMany({ data: added.map((decisionId) => ({ projectId: row.id, decisionId, workspaceId: row.workspaceId })), skipDuplicates: true });
      await tx.project.update({ where: { id: row.id }, data: { updatedAt: new Date() } });
      // The project and every Delivery section that lists it refetch.
      emitLive({ k: "project.changed", w: row.workspaceId, j: row.id, by: userId });
      return { ok: true as const };
    });
  },

  // Completing (FR-32, F8.3): the open-task choice is applied in the same
  // transaction as the status change.
  async complete(userId: string, input: CompleteProjectInput): Promise<ProjectDetail> {
    return prisma.$transaction(async (tx) => {
      const role = await requireWorkMember(tx, userId, input.workspaceId);
      const row = await lockProject(tx, input.workspaceId, input.projectId);
      const actor = await memberActor(tx, userId);
      const choice = input.openTasks;
      if (choice.action === "move") {
        if (choice.projectId === row.id) throw new AppError("BAD_REQUEST", "Choose another project.");
        const target = await tx.project.findFirst({ where: { id: choice.projectId, workspaceId: row.workspaceId }, select: { id: true } });
        if (!target) throw new AppError("BAD_REQUEST", "Choose a project of this workspace.");
      }
      if (choice.action !== "leave") {
        const open = await tx.task.findMany({ where: { projectId: row.id, status: { in: [...OPEN_STATUSES] } }, select: TASK_WRITE_SELECT, orderBy: { number: "asc" } });
        for (const task of open) {
          await applyTaskChanges(tx, task, choice.action === "cancel" ? { status: "CANCELED" } : { projectId: choice.projectId }, actor);
        }
      }
      if (row.status !== "COMPLETED") {
        await tx.project.update({ where: { id: row.id }, data: { status: "COMPLETED", ...statusDates(row, "COMPLETED", new Date()) } });
        await statusChanged(tx, row, actor, row.status, "COMPLETED");
      }
      return detail(tx, await loadProject(tx, input.workspaceId, row.id), userId, role);
    });
  },

  // Deleting (FR-33): the creator or a manager. Tasks stay, with no project,
  // and each says so in its history.
  async delete(userId: string, input: { workspaceId: string; projectId: string }): Promise<{ ok: true }> {
    return prisma.$transaction(async (tx) => {
      const role = await requireWorkMember(tx, userId, input.workspaceId);
      const row = await lockProject(tx, input.workspaceId, input.projectId);
      if (!canDeleteProject(role, row, userId)) throw new AppError("FORBIDDEN", "Only the project's creator or a workspace owner or admin can delete it.");
      const actor = await memberActor(tx, userId);
      const tasks = await tx.task.findMany({ where: { projectId: row.id }, select: { id: true } });
      if (tasks.length) {
        const now = new Date();
        await tx.taskEvent.createMany({
          data: tasks.map((task) => ({
            workspaceId: row.workspaceId, taskId: task.id, actorId: userId, actorLabel: actor.label,
            field: "project", fromValue: { id: row.id, name: row.name }, toValue: Prisma.JsonNull, createdAt: now,
          })),
        });
        await tx.task.updateMany({ where: { projectId: row.id }, data: { projectId: null } });
      }
      await tx.project.delete({ where: { id: row.id } });
      emitLive({ k: "project.changed", w: row.workspaceId, j: row.id, by: userId });
      // One notice for the project's tasks: boards, lists and task pages refetch.
      if (tasks.length) emitLive({ k: "task.changed", w: row.workspaceId, j: row.id, by: userId });
      return { ok: true as const };
    });
  },
};
