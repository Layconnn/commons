import type { z } from "zod";

import type {
  BulkTaskChange,
  BulkUpdateTasksInput,
  CreateTaskInput,
  CreateTaskResult,
  DecisionOption,
  DecisionSummary,
  ListTasksInput,
  MyTaskItem,
  MyTasksInput,
  MyTasksResult,
  TaskDetail,
  TaskListResult,
  TaskPrefixInfo,
  TaskRefInput,
  TaskSource,
  TaskStatusValue,
  UpdateTaskInput,
  deleteTaskInputSchema,
  setTaskPrefixInputSchema,
  taskDecisionOptionsInputSchema,
  taskPrefixInputSchema,
} from "@repo/validators/task";
import { Prisma, type WorkspaceRole } from "../../app/generated/prisma/client";

import { ERROR_COPY } from "../../lib/work/labels";
import { formatKey, proposePrefix } from "../../lib/work/keys";
import { markdownToPlain } from "../../lib/work/plain";
import { OPEN_STATUSES, priorityRank } from "../../lib/work/statuses";
import { cursorStart, dueBucket, encodeTaskCursor, groupCounts, MY_TASKS_GROUPS, orderTasks, type GroupLabels } from "../../lib/work/task-order";
import { positionBetween } from "../../lib/pages/order";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { captureError } from "../observability/sentry";
import { canReadPage, readablePageWhere } from "../pages/page.access";
import { extractMentions, normalizeUsername } from "../utils/mentions";
import { activityActorLabel, memberLabel, recordActivity } from "./activity.service";
import { canReadConversation, requireConversation } from "./conversation.access";
import { zoneDay } from "./decision-reminders.service";
import { notificationService } from "./notification.service";
import { TASK_LIST_SELECT, taskWhere, toTaskListItems, type TaskViewer } from "./task.query";
import type { WorkActor } from "../work/actor";
import { recomputeDelivery } from "../work/delivery";
import { recordWorkEvent } from "../work/events";
import { nextTaskNumber } from "../work/numbering";
import { applyTaskChanges, checkValues, emitTaskChanged, statusTimestamps, TASK_WRITE_SELECT, type TaskChanges } from "../work/task-write";
import { canDeleteTask, isManager, requireManager, requireTask, requireWorkMember } from "../work/work.access";
import { fullMemberWhere } from "../enterprise/membership";

type Tx = Prisma.TransactionClient;

// Tasks (work FRD, F1 to F3, FR-1 to FR-13; TDD, Tasks and delivery). Every
// change to a task's fields goes through applyTaskChanges (server/work/
// task-write.ts), which writes history, work events, delivery and the live
// notices; creation and deletion write their own activity and work events
// here, in the same transaction. Reads check membership first (requireTask,
// requireWorkMember), so another workspace's task is NOT_FOUND. Assignment
// notifications follow the TASK_CREATED and TASK_ASSIGNED work events
// (server/work/handlers/assigned.ts), so rules and people are told alike;
// mentions in a description are sent from here.

type RequestContext = { requestId?: string };

// The Tasks page orders at most this many matching rows in memory; a
// workspace with more sees the first by creation in each filter.
const LIST_SCAN_MAX = 10_000;
const MINE_TASKS_MAX = 500;
const MINE_ACTION_ITEMS_MAX = 200;
const DECISION_OPTIONS = 20;
const QUOTE_MAX = 300;
const CONFLICT_COPY = "Someone else changed this task. Reload to see their version, then try again.";
const STALE_SOURCE = "That message or comment is no longer available.";

const dayOf = (value: string | null | undefined) => (value ? new Date(`${value}T00:00:00.000Z`) : value === null ? null : undefined);

async function viewerToday(userId: string, now = new Date()): Promise<Date> {
  const preference = await prisma.userPreference.findUnique({ where: { userId }, select: { timeZone: true } });
  return zoneDay(now, preference?.timeZone);
}

type MemberActor = Extract<WorkActor, { kind: "member" }>;

async function memberActor(db: Pick<Tx, "user">, userId: string): Promise<MemberActor> {
  return { kind: "member", userId, label: await memberLabel(db, userId) };
}

// Members of the workspace @mentioned in the text, except the author.
async function mentionedMembers(workspaceId: string, authorId: string, text: string): Promise<Set<string>> {
  const usernames = extractMentions(text);
  if (!usernames.length) return new Set();
  const rows = await prisma.workspaceMember.findMany({
    where: { ...fullMemberWhere(workspaceId), userId: { not: authorId }, user: { username: { in: usernames } } },
    select: { userId: true, user: { select: { username: true } } },
  });
  return new Set(rows.filter((row) => usernames.includes(normalizeUsername(row.user.username ?? ""))).map((row) => row.userId));
}

// FR-12: one TASK_MENTION per newly mentioned member (row 3 plans them).
async function announceMentions(task: { id: string; workspaceId: string }, actor: { id: string; label: string }, before: string, after: string, context: RequestContext) {
  if (before === after) return;
  try {
    const [previous, now] = await Promise.all([mentionedMembers(task.workspaceId, actor.id, before), mentionedMembers(task.workspaceId, actor.id, after)]);
    const userIds = [...now].filter((userId) => !previous.has(userId));
    if (!userIds.length) return;
    await notificationService.enqueueWorkEvent({
      kind: "task_mentions", requestId: context.requestId, actorUserId: actor.id, actorLabel: actor.label, workspaceId: task.workspaceId,
      taskId: task.id, source: { kind: "description", id: task.id }, userIds,
    });
  } catch (error) {
    // The change is saved; a lost notification is reported, not thrown.
    captureError(error, { area: "task-mentions", taskId: task.id });
  }
}

type SourceFields = Pick<Prisma.TaskUncheckedCreateInput, "sourceKind" | "sourceQuote" | "sourceMessageId" | "sourceConversationId" | "sourceCommentId">;

// A task from a message or comment (FR-28): only from one the member can
// read, keeping a plain-text quote and where it came from.
async function resolveSource(tx: Tx, userId: string, workspaceId: string, source: NonNullable<CreateTaskInput["source"]>): Promise<SourceFields> {
  if (source.kind === "MESSAGE") {
    const message = await tx.message.findFirst({ where: { id: source.id, workspaceId, deletedAt: null, kind: { not: "SYSTEM" } }, select: { id: true, body: true, conversationId: true } });
    if (!message) throw new AppError("NOT_FOUND", STALE_SOURCE);
    await requireConversation(tx, userId, message.conversationId, "read", { workspaceId }).catch(() => {
      throw new AppError("NOT_FOUND", STALE_SOURCE);
    });
    return { sourceKind: "MESSAGE", sourceMessageId: message.id, sourceConversationId: message.conversationId, sourceQuote: markdownToPlain(message.body, QUOTE_MAX) || null };
  }
  const comment = await tx.comment.findFirst({ where: { id: source.id, workspaceId }, select: { id: true, body: true } });
  if (!comment) throw new AppError("NOT_FOUND", STALE_SOURCE);
  return { sourceKind: "COMMENT", sourceCommentId: comment.id, sourceQuote: markdownToPlain(comment.body, QUOTE_MAX) || null };
}

// The last position among tasks of a status: a new task goes at the end (FR-37).
async function endPosition(tx: Tx, workspaceId: string, status: TaskStatusValue): Promise<string> {
  const last = await tx.task.findFirst({ where: { workspaceId, status }, orderBy: [{ position: "desc" }], select: { position: true } });
  return positionBetween(last?.position ?? null, null);
}

function toChanges(input: Omit<UpdateTaskInput, "workspaceId" | "taskId" | "expectedUpdatedAt">): TaskChanges {
  const changes: TaskChanges = {};
  if (input.title !== undefined) changes.title = input.title;
  if (input.description !== undefined) changes.description = input.description;
  if (input.status !== undefined) changes.status = input.status;
  if (input.priority !== undefined) changes.priority = input.priority;
  if (input.estimate !== undefined) changes.estimate = input.estimate;
  if (input.assigneeId !== undefined) changes.assigneeId = input.assigneeId;
  const due = dayOf(input.dueOn);
  if (due !== undefined) changes.dueOn = due;
  if (input.decisionId !== undefined) changes.decisionId = input.decisionId;
  if (input.projectId !== undefined) changes.projectId = input.projectId;
  if (input.cycleId !== undefined) changes.cycleId = input.cycleId;
  if (input.teamId !== undefined) changes.teamId = input.teamId;
  return changes;
}

function bulkChanges(change: BulkTaskChange): TaskChanges {
  switch (change.field) {
    case "status": return { status: change.value };
    case "priority": return { priority: change.value };
    case "assignee": return { assigneeId: change.value };
    case "due": return { dueOn: dayOf(change.value) ?? null };
    case "decision": return { decisionId: change.value };
    case "project": return { projectId: change.value };
    case "cycle": return { cycleId: change.value };
  }
}

async function decisionSummaries(db: Tx, workspaceId: string, ids: string[]): Promise<Map<string, DecisionSummary & { decidedAt: Date | null }>> {
  if (!ids.length) return new Map();
  const [decisions, replaced] = await Promise.all([
    db.decision.findMany({ where: { id: { in: ids }, workspaceId, deletedAt: null }, select: { id: true, number: true, question: true, status: true, deliveredAt: true, decidedAt: true } }),
    db.decisionSupersession.findMany({
      where: { workspaceId, previousDecisionId: { in: ids } },
      select: { previousDecisionId: true, replacementDecision: { select: { id: true, number: true, question: true, deletedAt: true } } },
    }),
  ]);
  const replacement = new Map(replaced.filter((row) => !row.replacementDecision.deletedAt).map((row) => [row.previousDecisionId, row.replacementDecision]));
  return new Map(decisions.map((decision) => {
    const next = decision.status === "SUPERSEDED" ? replacement.get(decision.id) : undefined;
    return [decision.id, {
      id: decision.id, number: decision.number, question: decision.question, status: decision.status, deliveredAt: decision.deliveredAt, decidedAt: decision.decidedAt,
      replacement: next ? { id: next.id, number: next.number, question: next.question } : null,
    }];
  }));
}

const CONVERSATION_TITLE: Record<string, string> = { DIRECT: "From a direct message", GROUP: "From a direct message", PRIVATE_CHANNEL: "From a private channel" };

// Where it came from (FR-19, FR-26, FR-28), with private sources reduced to
// a generic title for people who cannot read them (NFR-14).
async function describeSource(userId: string, task: {
  workspaceId: string; sourceKind: string | null; sourceQuote: string | null; decisionId: string | null; sourcePageId: string | null; sourcePageBlockId: string | null;
  sourceMessageId: string | null; sourceConversationId: string | null; sourceCommentId: string | null;
}): Promise<TaskSource | null> {
  switch (task.sourceKind) {
    case "FOLLOW_UP": return { kind: "FOLLOW_UP", quote: task.sourceQuote, decisionId: task.decisionId };
    case "ACTION_ITEM": {
      const page = task.sourcePageId ? await prisma.page.findUnique({ where: { id: task.sourcePageId }, select: { title: true } }) : null;
      const readable = Boolean(page && task.sourcePageId && await canReadPage(prisma, userId, task.sourcePageId));
      return {
        kind: "ACTION_ITEM", quote: task.sourceQuote, readable,
        pageId: readable ? task.sourcePageId : null, blockId: readable ? task.sourcePageBlockId : null,
        title: readable ? (page!.title.trim() || "Untitled") : "From a private page",
      };
    }
    case "MESSAGE": {
      const conversation = task.sourceConversationId ? await prisma.conversation.findUnique({ where: { id: task.sourceConversationId }, select: { kind: true, name: true } }) : null;
      const readable = Boolean(conversation && task.sourceConversationId && await canReadConversation(prisma, userId, task.sourceConversationId));
      const title = !conversation ? "From a message" : readable
        ? (conversation.kind === "PUBLIC_CHANNEL" || conversation.kind === "PRIVATE_CHANNEL" ? `#${conversation.name ?? "channel"}` : "A direct message")
        : CONVERSATION_TITLE[conversation.kind] ?? "From a message";
      return { kind: "MESSAGE", quote: task.sourceQuote, readable, conversationId: readable ? task.sourceConversationId : null, messageId: readable ? task.sourceMessageId : null, title };
    }
    case "COMMENT": {
      const comment = task.sourceCommentId ? await prisma.comment.findFirst({ where: { id: task.sourceCommentId, workspaceId: task.workspaceId }, select: { discussionId: true, discussion: { select: { title: true } } } }) : null;
      return { kind: "COMMENT", quote: task.sourceQuote, readable: Boolean(comment), discussionId: comment?.discussionId ?? null, commentId: comment ? task.sourceCommentId : null, title: comment?.discussion.title ?? "From a comment" };
    }
    default: return null;
  }
}

const DETAIL_SELECT = {
  ...TASK_LIST_SELECT, teamId: true, description: true, createdById: true, createdByLabel: true, createdByRuleId: true, startedAt: true, completedAt: true, canceledAt: true,
  sourceKind: true, sourceQuote: true, sourcePageId: true, sourcePageBlockId: true, sourceMessageId: true, sourceConversationId: true, sourceCommentId: true,
  workspace: { select: { taskPrefix: true, taskPrefixAliases: true } },
} as const satisfies Prisma.TaskSelect;

async function detailOf(userId: string, role: WorkspaceRole, taskId: string): Promise<TaskDetail> {
  const row = await prisma.task.findUnique({ where: { id: taskId }, select: DETAIL_SELECT });
  if (!row) throw new AppError("NOT_FOUND", ERROR_COPY.taskDeleted);
  const { workspace, description, teamId, createdById, createdByLabel, createdByRuleId, startedAt, completedAt, canceledAt, ...rest } = row;
  const [[item], decisions, source] = await Promise.all([
    toTaskListItems(prisma, [rest]),
    decisionSummaries(prisma, row.workspaceId, row.decisionId ? [row.decisionId] : []),
    describeSource(userId, row),
  ]);
  const decision = row.decisionId ? decisions.get(row.decisionId) : undefined;
  return {
    ...item!,
    description,
    createdBy: { id: createdById, label: createdByLabel, ruleId: createdByRuleId },
    source,
    decision: decision ? { id: decision.id, number: decision.number, question: decision.question, status: decision.status, deliveredAt: decision.deliveredAt, replacement: decision.replacement } : null,
    teamId,
    startedAt,
    completedAt,
    canceledAt,
    prefixes: { current: workspace.taskPrefix ?? "TASK", aliases: workspace.taskPrefixAliases },
    viewer: { canDelete: canDeleteTask(role, { createdById }, userId) },
  };
}

// The slim fields the list orders by.
const ORDER_SELECT = {
  id: true, number: true, status: true, priority: true, position: true, dueOn: true, createdAt: true, updatedAt: true,
  assigneeId: true, projectId: true, decisionId: true,
} as const satisfies Prisma.TaskSelect;

async function groupLabels(group: ListTasksInput["group"], rows: { assigneeId: string | null; projectId: string | null; decisionId: string | null }[]): Promise<GroupLabels> {
  const ids = (pick: (row: (typeof rows)[number]) => string | null) => [...new Set(rows.map(pick).filter((id): id is string => Boolean(id)))];
  if (group === "assignee") {
    const users = await prisma.user.findMany({ where: { id: { in: ids((row) => row.assigneeId) } }, select: { id: true, name: true, username: true } });
    return { assignees: new Map(users.map((user) => [user.id, activityActorLabel(user)])) };
  }
  if (group === "project") {
    const projects = await prisma.project.findMany({ where: { id: { in: ids((row) => row.projectId) } }, select: { id: true, name: true } });
    return { projects: new Map(projects.map((project) => [project.id, project.name])) };
  }
  if (group === "decision") {
    const decisions = await prisma.decision.findMany({ where: { id: { in: ids((row) => row.decisionId) } }, select: { id: true, number: true } });
    return { decisions: new Map(decisions.map((decision) => [decision.id, decision.number])) };
  }
  return {};
}

type DeleteInput = z.infer<typeof deleteTaskInputSchema>;
type SetPrefixInput = z.infer<typeof setTaskPrefixInputSchema>;
type PrefixInput = z.infer<typeof taskPrefixInputSchema>;
type DecisionOptionsInput = z.infer<typeof taskDecisionOptionsInputSchema>;

export const taskService = {
  // FR-1: the next number (and the first prefix, FR-2), the end of its status
  // column, a "created" history line, TASK_CREATED activity and work event,
  // and delivery of its decision, in one transaction.
  async create(userId: string, input: CreateTaskInput, context: RequestContext = {}): Promise<CreateTaskResult> {
    await requireWorkMember(prisma, userId, input.workspaceId);
    // Pressing Create twice makes one task: the key is the creator's own.
    const idempotencyKey = input.idempotencyKey ? `new:${userId}:${input.idempotencyKey}` : null;
    if (idempotencyKey) {
      const existing = await prisma.task.findUnique({ where: { idempotencyKey }, select: { id: true, number: true, workspaceId: true, workspace: { select: { taskPrefix: true } } } });
      if (existing && existing.workspaceId === input.workspaceId) return { id: existing.id, number: existing.number, key: formatKey(existing.workspace.taskPrefix ?? "TASK", existing.number) };
    }
    const status = input.status ?? "TODO";
    const now = new Date();
    const fields: TaskChanges = {
      assigneeId: input.assigneeId ?? null,
      dueOn: dayOf(input.dueOn) ?? null,
      decisionId: input.decisionId ?? null,
      projectId: input.projectId ?? null,
      cycleId: input.cycleId ?? null,
      estimate: input.estimate ?? null,
      teamId: input.teamId ?? null,
    };
    const result = await prisma.$transaction(async (tx) => {
      const actor = await memberActor(tx, userId);
      await checkValues(tx, { workspaceId: input.workspaceId }, fields);
      const source = input.source ? await resolveSource(tx, userId, input.workspaceId, input.source) : {};
      const { number, prefix } = await nextTaskNumber(tx, input.workspaceId);
      const position = await endPosition(tx, input.workspaceId, status);
      const created = await tx.task.create({
        data: {
          workspaceId: input.workspaceId, number, title: input.title, description: input.description ?? "", status, priority: input.priority ?? "NONE",
          estimate: fields.estimate, position, assigneeId: fields.assigneeId, dueOn: fields.dueOn, decisionId: fields.decisionId,
          projectId: fields.projectId, cycleId: fields.cycleId, addedToCycleAt: fields.cycleId ? now : null, teamId: fields.teamId,
          createdById: userId, createdByLabel: actor.label, idempotencyKey, ...source,
          ...statusTimestamps({ status: "TODO", startedAt: null, completedAt: null, canceledAt: null }, status, now),
        },
        select: { ...TASK_WRITE_SELECT, createdById: true },
      });
      const key = formatKey(prefix, number);
      await tx.taskEvent.create({ data: { workspaceId: input.workspaceId, taskId: created.id, actorId: userId, actorLabel: actor.label, field: "created", toValue: { key, title: created.title }, createdAt: now } });
      await recordActivity(tx, {
        workspaceId: input.workspaceId, actorUserId: userId, actorLabel: actor.label, kind: "TASK_CREATED", subjectType: "TASK", subjectId: created.id,
        summary: { key, title: created.title, ...(created.decisionId ? { decisionId: created.decisionId } : {}) },
      });
      await recordWorkEvent(tx, {
        workspaceId: input.workspaceId, kind: "TASK_CREATED", taskIds: [created.id], decisionId: created.decisionId, actor,
        payload: { status, assigneeId: created.assigneeId },
      });
      // A new open task clears Delivered; a task created Done can set it (FR-23).
      if (created.decisionId) await recomputeDelivery(tx, created.decisionId, actor);
      return { created, key, actor };
    });
    emitTaskChanged(result.created, null, result.actor);
    await announceMentions(result.created, { id: userId, label: result.actor.label }, "", result.created.description, context);
    return { id: result.created.id, key: result.key, number: result.created.number };
  },

  // FR-3: any field; title and description only against the version the
  // editor started from, so a concurrent edit is never overwritten silently.
  async update(userId: string, input: UpdateTaskInput, context: RequestContext = {}): Promise<TaskDetail> {
    const { role } = await requireTask(prisma, userId, { workspaceId: input.workspaceId, taskId: input.taskId });
    const { workspaceId, taskId, expectedUpdatedAt, ...rest } = input;
    void workspaceId;
    const changes = toChanges(rest);
    const outcome = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Task" WHERE "id" = ${taskId} FOR UPDATE`;
      const task = await tx.task.findUnique({ where: { id: taskId }, select: TASK_WRITE_SELECT });
      if (!task) throw new AppError("NOT_FOUND", ERROR_COPY.taskDeleted);
      const editsText = changes.title !== undefined || changes.description !== undefined;
      if (editsText && expectedUpdatedAt && task.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) {
        // The same text as now is not a conflict (a repeated save).
        const same = (changes.title === undefined || changes.title === task.title) && (changes.description === undefined || changes.description === task.description);
        if (!same) throw new AppError("CONFLICT", CONFLICT_COPY);
      }
      const actor = await memberActor(tx, userId);
      const result = await applyTaskChanges(tx, task, changes, actor);
      return { before: task.description, after: result.task.description, actor };
    });
    await announceMentions({ id: taskId, workspaceId: input.workspaceId }, { id: userId, label: outcome.actor.label }, outcome.before, outcome.after, context);
    return detailOf(userId, role, taskId);
  },

  // One field on up to 50 tasks, in one transaction (history per task).
  async bulkUpdate(userId: string, input: BulkUpdateTasksInput): Promise<{ updated: number }> {
    await requireWorkMember(prisma, userId, input.workspaceId);
    const changes = bulkChanges(input.change);
    return prisma.$transaction(async (tx) => {
      const tasks = await tx.task.findMany({ where: { id: { in: input.taskIds }, workspaceId: input.workspaceId }, orderBy: { number: "asc" }, select: TASK_WRITE_SELECT });
      if (tasks.length !== input.taskIds.length) throw new AppError("NOT_FOUND", "Some of those tasks no longer exist. Reload and try again.");
      const actor = await memberActor(tx, userId);
      let updated = 0;
      for (const task of tasks) {
        const result = await applyTaskChanges(tx, task, changes, actor);
        if (result.changed.length) updated += 1;
      }
      return { updated };
    }, { timeout: 30_000 });
  },

  // FR-9: its creator or a manager. Comments, history and links go with it;
  // its number is never reused; its decision's delivery is recomputed.
  async delete(userId: string, input: DeleteInput): Promise<{ ok: true }> {
    const { task, role, prefix } = await requireTask(prisma, userId, { workspaceId: input.workspaceId, taskId: input.taskId });
    if (!canDeleteTask(role, task, userId)) throw new AppError("FORBIDDEN", "Only the task's creator or a workspace owner or admin can delete it.");
    const actor = await prisma.$transaction(async (tx) => {
      const who = await memberActor(tx, userId);
      const key = formatKey(prefix ?? "TASK", task.number);
      await recordActivity(tx, {
        workspaceId: task.workspaceId, actorUserId: userId, actorLabel: who.label, kind: "TASK_DELETED", subjectType: "TASK", subjectId: task.id,
        summary: { key, title: task.title, ...(task.decisionId ? { decisionId: task.decisionId } : {}) },
      });
      await tx.task.delete({ where: { id: task.id } });
      // Removing the last open task can deliver its decision (FR-23).
      if (task.decisionId) await recomputeDelivery(tx, task.decisionId, who);
      return who;
    });
    emitTaskChanged(task, null, actor);
    return { ok: true };
  },

  async get(userId: string, input: TaskRefInput): Promise<TaskDetail> {
    const { task, role } = await requireTask(prisma, userId, input);
    return detailOf(userId, role, task.id);
  },

  // FR-5: one page of 50 in group then sort order, with a count per group.
  async list(userId: string, input: ListTasksInput, now = new Date()): Promise<TaskListResult> {
    await requireWorkMember(prisma, userId, input.workspaceId);
    const viewer: TaskViewer = { userId, today: await viewerToday(userId, now) };
    const slim = await prisma.task.findMany({
      where: taskWhere(input.workspaceId, input.tab, input.filters, viewer),
      orderBy: { number: "asc" },
      take: LIST_SCAN_MAX,
      select: ORDER_SELECT,
    });
    const labels = await groupLabels(input.group, slim);
    const ordered = orderTasks(slim, input.group, input.sort, labels);
    const start = cursorStart(input.cursor, ordered);
    const page = ordered.slice(start, start + input.take);
    const rows = page.length ? await prisma.task.findMany({ where: { id: { in: page.map((row) => row.id) } }, select: TASK_LIST_SELECT }) : [];
    const byId = new Map(rows.map((row) => [row.id, row]));
    const items = await toTaskListItems(prisma, page.map((row) => byId.get(row.id)).filter((row): row is NonNullable<typeof row> => Boolean(row)));
    const end = start + page.length;
    return {
      items,
      groups: groupCounts(slim, input.group, labels),
      nextCursor: end < ordered.length && page.length ? encodeTaskCursor(end, page.at(-1)!.id) : null,
    };
  },

  // FR-8: my open tasks across my workspaces and my unconverted open action
  // items in pages I can read, grouped by when they are due in my zone.
  async mine(userId: string, input: MyTasksInput, now = new Date()): Promise<MyTasksResult> {
    const memberships = await prisma.workspaceMember.findMany({
      where: fullMemberWhere(input.workspaceId, userId),
      select: { workspace: { select: { id: true, name: true } } },
    });
    const workspaces = new Map(memberships.map((row) => [row.workspace.id, row.workspace]));
    const workspaceIds = [...workspaces.keys()];
    if (!workspaceIds.length) return { groups: [] };
    const today = await viewerToday(userId, now);
    const [rows, actionItems] = await Promise.all([
      prisma.task.findMany({ where: { assigneeId: userId, status: { in: [...OPEN_STATUSES] }, workspaceId: { in: workspaceIds } }, orderBy: { dueOn: { sort: "asc", nulls: "last" } }, take: MINE_TASKS_MAX, select: TASK_LIST_SELECT }),
      input.includeActionItems
        ? prisma.pageTask.findMany({
          where: { assigneeId: userId, checked: false, taskId: null, workspaceId: { in: workspaceIds }, page: readablePageWhere(userId) },
          orderBy: [{ dueOn: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
          take: MINE_ACTION_ITEMS_MAX,
          select: { id: true, workspaceId: true, pageId: true, blockId: true, text: true, dueOn: true, page: { select: { title: true } } },
        })
        : [],
    ]);
    const tasks = await toTaskListItems(prisma, rows);
    const items: (MyTaskItem & { due: Date | null; rank: number; order: number })[] = [
      ...tasks.map((task) => ({ kind: "task" as const, workspace: workspaces.get(task.workspaceId)!, task, due: task.dueOn, rank: priorityRank(task.priority), order: task.number })),
      ...actionItems.map((item) => ({
        kind: "actionItem" as const, workspace: workspaces.get(item.workspaceId)!,
        actionItem: { id: item.id, pageId: item.pageId, pageTitle: item.page.title.trim() || "Untitled", blockId: item.blockId, text: item.text, dueOn: item.dueOn },
        due: item.dueOn, rank: priorityRank("NONE"), order: Number.MAX_SAFE_INTEGER,
      })),
    ];
    const groups = MY_TASKS_GROUPS.map((group) => ({
      group,
      items: items
        .filter((item) => dueBucket(item.due, today) === group)
        .sort((a, b) => (a.due?.getTime() ?? 0) - (b.due?.getTime() ?? 0) || a.rank - b.rank || a.order - b.order)
        .map(({ due, rank, order, ...item }) => { void due; void rank; void order; return item as MyTaskItem; }),
    })).filter((group) => group.items.length);
    return { groups };
  },

  async prefix(userId: string, input: PrefixInput): Promise<TaskPrefixInfo> {
    const role = await requireWorkMember(prisma, userId, input.workspaceId);
    const workspace = await prisma.workspace.findUniqueOrThrow({ where: { id: input.workspaceId }, select: { name: true, taskPrefix: true, taskPrefixAliases: true } });
    return { prefix: workspace.taskPrefix, proposed: workspace.taskPrefix ?? proposePrefix(workspace.name), aliases: workspace.taskPrefixAliases, canChange: isManager(role) };
  },

  // FR-2: managers only. The old prefix becomes an alias, so old keys keep
  // resolving in Cmd-K, search and GitHub; a prefix another workspace on the
  // same GitHub installation uses is refused.
  async setPrefix(userId: string, input: SetPrefixInput): Promise<TaskPrefixInfo> {
    await requireManager(prisma, userId, input.workspaceId, "Only a workspace owner or admin can change the task prefix.");
    const prefix = input.prefix.toUpperCase();
    await prisma.$transaction(async (tx) => {
      const [workspace] = await tx.$queryRaw<{ taskPrefix: string | null; taskPrefixAliases: string[] }[]>`
        SELECT "taskPrefix", "taskPrefixAliases" FROM "Workspace" WHERE "id" = ${input.workspaceId} FOR UPDATE`;
      if (!workspace || workspace.taskPrefix === prefix) return;
      const installations = await tx.gitHubConnection.findMany({ where: { workspaceId: input.workspaceId }, select: { installationRef: true } });
      if (installations.length) {
        const others = await tx.gitHubConnection.findMany({
          where: { installationRef: { in: installations.map((row) => row.installationRef) }, workspaceId: { not: input.workspaceId } },
          select: { workspace: { select: { taskPrefix: true, taskPrefixAliases: true } } },
        });
        if (others.some(({ workspace: other }) => other.taskPrefix === prefix || other.taskPrefixAliases.includes(prefix))) {
          throw new AppError("CONFLICT", ERROR_COPY.prefixTaken(prefix));
        }
      }
      const aliases = [...new Set([...workspace.taskPrefixAliases, ...(workspace.taskPrefix ? [workspace.taskPrefix] : [])])].filter((alias) => alias !== prefix);
      await tx.workspace.update({ where: { id: input.workspaceId }, data: { taskPrefix: prefix, taskPrefixAliases: aliases } });
    });
    // Every key in the workspace reads differently: lists, tasks and settings refetch.
    emitLive({ k: "task.changed", w: input.workspaceId, by: userId });
    return taskService.prefix(userId, { workspaceId: input.workspaceId });
  },

  // The decision picker (FR-17): by number or words of the question.
  async decisionOptions(userId: string, input: DecisionOptionsInput): Promise<DecisionOption[]> {
    await requireWorkMember(prisma, userId, input.workspaceId);
    const query = input.query.trim();
    const number = /^(?:d|#|decision\s*)?(\d{1,7})$/i.exec(query)?.[1];
    const rows = await prisma.decision.findMany({
      where: {
        workspaceId: input.workspaceId, deletedAt: null,
        ...(number ? { OR: [{ number: Number(number) }, { question: { contains: query, mode: "insensitive" } }] } : query ? { question: { contains: query, mode: "insensitive" } } : {}),
      },
      orderBy: [{ number: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
      take: DECISION_OPTIONS,
      select: { id: true },
    });
    const ids = [...new Set([...(input.selectedId && !query ? [input.selectedId] : []), ...rows.map((row) => row.id)])];
    const summaries = await decisionSummaries(prisma, input.workspaceId, ids);
    return ids.map((id) => summaries.get(id)).filter((row): row is NonNullable<typeof row> => Boolean(row));
  },
};

