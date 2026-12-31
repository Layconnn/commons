import type { TaskCommentView } from "@repo/validators/task";
import { TASK_COMMENT_MAX } from "@repo/validators/task";

import type { Prisma, WorkspaceRole } from "../../app/generated/prisma/client";
import { ruleActorLabel } from "../../lib/work/labels";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { isManager, requireTask, requireWorkMember } from "../work/work.access";
import { activityActorLabel } from "./activity.service";
import { notificationService } from "./notification.service";
import { mentionedMemberIds } from "./task-mentions";

type Tx = Prisma.TransactionClient;
type RequestContext = { requestId: string };

// Task comments (work FRD, F4, FR-14 to FR-16, Permissions; TDD, APIs).
// Members comment on any task of their workspace (1 to 4,000 characters of
// Markdown), edit their own comments ("(edited)") and delete their own;
// managers delete any. A deleted comment keeps its place and reads "This
// comment was deleted."; its body is cleared. Rules comment through
// createAsRule (FR-65), authored by "Commons automation · <rule>", which
// nobody edits and managers delete.
//
// Live: every change emits task.comments (w, i), which refreshes the task's
// comments and history (lib/live/rules.ts). Tasks are readable by the whole
// workspace, so the notice goes to ws: and carries ids only. New comments
// plan TASK_COMMENT (work-notifications/comments.ts) and new mentions plan
// TASK_MENTION (work-notifications/mentions.ts) through the notification
// queue. Comments are not activity events: FR-76 lists the work events that
// are, and a task's comment stream would flood the feed.

export const COMMENT_NOT_FOUND = "This comment no longer exists.";
export const COMMENT_DELETED = "This comment was deleted.";
const NOT_AUTHOR = "You can only edit your own comments.";
const CANNOT_DELETE = "You can only delete your own comments.";
// A task shows at most this many comments (the newest, oldest first).
const LIST_LIMIT = 500;

export type RuleCommentInput = {
  taskId: string;
  body: string;
  rule: { id: string; name: string };
};

const commentSelect = {
  id: true, workspaceId: true, taskId: true, authorId: true, authorLabel: true, authorRuleId: true,
  body: true, editedAt: true, deletedAt: true, createdAt: true,
  author: { select: { name: true, username: true, avatarKey: true } },
} satisfies Prisma.TaskCommentSelect;

type CommentRow = Prisma.TaskCommentGetPayload<{ select: typeof commentSelect }>;

export function commentView(userId: string, role: WorkspaceRole, comment: CommentRow): TaskCommentView {
  const deleted = Boolean(comment.deletedAt);
  const own = Boolean(comment.authorId) && comment.authorId === userId;
  return {
    id: comment.id,
    body: deleted ? "" : comment.body,
    author: {
      id: comment.authorId,
      label: comment.author ? activityActorLabel(comment.author) : comment.authorLabel,
      avatarKey: comment.author?.avatarKey ?? null,
      ruleId: comment.authorRuleId,
    },
    createdAt: comment.createdAt,
    editedAt: comment.editedAt,
    deleted,
    viewer: { canEdit: !deleted && own, canDelete: !deleted && (own || isManager(role)) },
  };
}

async function authorLabel(userId: string): Promise<string> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, username: true } });
  if (!user) throw new AppError("UNAUTHORIZED", "Sign in again to continue.");
  return activityActorLabel(user);
}

function announce(workspaceId: string, taskId: string, by?: string) {
  emitLive({ k: "task.comments", w: workspaceId, i: taskId, ...(by ? { by } : {}) });
}

// A comment of the workspace (NOT_FOUND for anyone outside it).
async function commentFor(userId: string, workspaceId: string, commentId: string) {
  const role = await requireWorkMember(prisma, userId, workspaceId);
  const comment = await prisma.taskComment.findFirst({ where: { id: commentId, workspaceId }, select: commentSelect });
  if (!comment) throw new AppError("NOT_FOUND", COMMENT_NOT_FOUND);
  return { role, comment };
}

// Commenting shows the task was read: the caller's comment and mention
// notifications for it are done (TASK_COMMENT is one per task until read).
async function markTaskRead(userId: string, taskId: string) {
  const result = await prisma.notification.updateMany({
    where: { recipientUserId: userId, taskId, readAt: null, type: { in: ["TASK_COMMENT", "TASK_MENTION"] } },
    data: { readAt: new Date() },
  });
  if (result.count) emitLive({ k: "home.dismissed", u: userId, by: userId });
}

// A deleted comment leaves nothing to answer: its notifications are done, so
// the next comment on the task notifies again.
async function settleNotificationsFor(taskId: string, commentId: string) {
  const where = {
    taskId, readAt: null, type: { in: ["TASK_COMMENT", "TASK_MENTION"] as ("TASK_COMMENT" | "TASK_MENTION")[] },
    metadata: { path: ["commentId"], equals: commentId },
  };
  const recipients = await prisma.notification.findMany({ where, select: { recipientUserId: true } });
  if (!recipients.length) return;
  await prisma.notification.updateMany({ where, data: { readAt: new Date() } });
  for (const recipient of new Set(recipients.map((row) => row.recipientUserId))) emitLive({ k: "home.dismissed", u: recipient, by: recipient });
}

async function notifyMentions(workspaceId: string, taskId: string, actor: { userId: string; label: string }, commentId: string, userIds: string[], context: RequestContext) {
  if (!userIds.length) return;
  await notificationService.enqueueWorkEvent({
    kind: "task_mentions", requestId: context.requestId, actorUserId: actor.userId, actorLabel: actor.label, workspaceId, taskId,
    source: { kind: "comment", id: commentId }, userIds,
  });
}

const missingRow = (error: unknown) => Boolean(error && typeof error === "object" && "code" in error && (error.code === "P2003" || error.code === "P2025"));

export const taskCommentService = {
  // A task's comments, oldest first (the newest 500), deleted ones in place.
  async list(userId: string, input: { workspaceId: string; taskId: string }): Promise<TaskCommentView[]> {
    const { task, role } = await requireTask(prisma, userId, { workspaceId: input.workspaceId, taskId: input.taskId });
    const rows = await prisma.taskComment.findMany({
      where: { taskId: task.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: LIST_LIMIT,
      select: commentSelect,
    });
    return rows.reverse().map((row) => commentView(userId, role, row));
  },

  async create(userId: string, input: { workspaceId: string; taskId: string; body: string }, context: RequestContext): Promise<TaskCommentView> {
    const { task, role } = await requireTask(prisma, userId, { workspaceId: input.workspaceId, taskId: input.taskId });
    const label = await authorLabel(userId);
    const body = input.body.trim();
    const comment = await prisma.taskComment.create({
      data: { workspaceId: task.workspaceId, taskId: task.id, authorId: userId, authorLabel: label, body },
      select: commentSelect,
    }).catch((error: unknown) => {
      // The task was deleted between the check and the write.
      if (missingRow(error)) throw new AppError("NOT_FOUND", "Task not found.");
      throw error;
    });
    announce(task.workspaceId, task.id, userId);
    await markTaskRead(userId, task.id);
    const mentioned = await mentionedMemberIds(task.workspaceId, userId, body);
    await notifyMentions(task.workspaceId, task.id, { userId, label }, comment.id, mentioned, context);
    await notificationService.enqueueWorkEvent({
      kind: "task_comment", requestId: context.requestId, actorUserId: userId, actorLabel: label,
      workspaceId: task.workspaceId, taskId: task.id, commentId: comment.id,
    });
    return commentView(userId, role, comment);
  },

  // Authors edit their own comments; only members newly mentioned hear about
  // it (FR-12).
  async edit(userId: string, input: { workspaceId: string; commentId: string; body: string }, context: RequestContext): Promise<TaskCommentView> {
    const { role, comment } = await commentFor(userId, input.workspaceId, input.commentId);
    if (comment.deletedAt) throw new AppError("NOT_FOUND", COMMENT_DELETED);
    if (!comment.authorId || comment.authorId !== userId) throw new AppError("FORBIDDEN", NOT_AUTHOR);
    const body = input.body.trim();
    if (body === comment.body) return commentView(userId, role, comment);
    const updated = await prisma.taskComment.update({ where: { id: comment.id }, data: { body, editedAt: new Date() }, select: commentSelect });
    announce(comment.workspaceId, comment.taskId, userId);
    const [before, after] = await Promise.all([
      mentionedMemberIds(comment.workspaceId, userId, comment.body),
      mentionedMemberIds(comment.workspaceId, userId, body),
    ]);
    const added = after.filter((id) => !before.includes(id));
    const label = updated.author ? activityActorLabel(updated.author) : updated.authorLabel;
    await notifyMentions(comment.workspaceId, comment.taskId, { userId, label }, comment.id, added, context);
    return commentView(userId, role, updated);
  },

  // The author, or a manager (FRD Permissions). Deleting twice is a no-op.
  async delete(userId: string, input: { workspaceId: string; commentId: string }): Promise<{ ok: true }> {
    const { role, comment } = await commentFor(userId, input.workspaceId, input.commentId);
    const own = Boolean(comment.authorId) && comment.authorId === userId;
    if (!own && !isManager(role)) throw new AppError("FORBIDDEN", CANNOT_DELETE);
    if (comment.deletedAt) return { ok: true };
    const result = await prisma.taskComment.updateMany({ where: { id: comment.id, deletedAt: null }, data: { body: "", deletedAt: new Date() } });
    if (result.count) {
      await settleNotificationsFor(comment.taskId, comment.id);
      announce(comment.workspaceId, comment.taskId, userId);
    }
    return { ok: true };
  },

  // A rule's "add a comment" action (FR-65): authored by "Commons automation ·
  // <rule>", in the run's transaction, with a history line (FR-16) and a
  // task.comments notice without `by`, so every tab announces it (FR-70).
  // A rule's comment plans no notifications: the rule's notify action is how
  // a rule tells people, and a notification planned inside the run's
  // transaction could run before the comment commits.
  async createAsRule(tx: Tx, input: RuleCommentInput): Promise<{ id: string }> {
    const body = input.body.trim().slice(0, TASK_COMMENT_MAX).trim();
    if (!body) throw new AppError("BAD_REQUEST", "The comment is empty.");
    const task = await tx.task.findUnique({ where: { id: input.taskId }, select: { id: true, workspaceId: true } });
    if (!task) throw new AppError("NOT_FOUND", "Task not found.");
    const label = ruleActorLabel(input.rule.name);
    const comment = await tx.taskComment.create({
      data: { workspaceId: task.workspaceId, taskId: task.id, authorId: null, authorLabel: label, authorRuleId: input.rule.id, body },
      select: { id: true },
    });
    await tx.taskEvent.create({
      data: {
        workspaceId: task.workspaceId, taskId: task.id, actorId: null, actorLabel: label, ruleId: input.rule.id,
        field: "comment", toValue: { commentId: comment.id },
      },
    });
    announce(task.workspaceId, task.id);
    return comment;
  },
};
