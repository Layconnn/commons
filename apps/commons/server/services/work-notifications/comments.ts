import { prisma } from "../../db/prisma";
import type { NotificationJobData } from "../../queue/notification.queue";
import { mentionedMemberIds } from "../task-mentions";
import type { TaskCommentEvent } from "./events";
import { notifiedTask } from "./task-ref";
import { fullMemberWhere } from "../../enterprise/membership";

// TASK_COMMENT to the assignee, the creator and earlier commenters, not the
// author, one per task until read (work FRD, FR-15); dedupe
// task-comment:<taskId>:<recipient>:<n>, as H4's page comments.
//
// n is the number of the task's comments the recipient had seen when they
// last read its TASK_COMMENT notification (0 before any), so a task with an
// unread notification adds nothing, and the first comment after a read
// starts a new one. A member the comment mentions gets the mention instead
// (planTaskMentions). Recipients are filtered to current members of the
// workspace (FR-77); a comment deleted before the job runs notifies nobody.
export async function planTaskComment(event: TaskCommentEvent): Promise<NotificationJobData[]> {
  const task = await notifiedTask(event.taskId, event.workspaceId);
  if (!task) return [];
  const comment = await prisma.taskComment.findFirst({
    where: { id: event.commentId, taskId: task.id },
    select: { id: true, authorId: true, body: true, createdAt: true, deletedAt: true },
  });
  if (!comment || comment.deletedAt) return [];
  const author = comment.authorId;
  // Comments up to this one: later ones plan their own notifications.
  const upTo = await prisma.taskComment.findMany({
    where: { taskId: task.id, createdAt: { lte: comment.createdAt } },
    select: { id: true, authorId: true, createdAt: true, deletedAt: true },
  });
  const mentioned = new Set(await mentionedMemberIds(event.workspaceId, author, comment.body));
  const candidates = [...new Set([task.assigneeId, task.createdById, ...upTo.filter((item) => item.id !== comment.id && !item.deletedAt).map((item) => item.authorId)])]
    .filter((userId): userId is string => typeof userId === "string" && userId !== author && userId !== event.actorUserId && !mentioned.has(userId));
  if (!candidates.length) return [];
  const members = await prisma.workspaceMember.findMany({ where: { ...fullMemberWhere(event.workspaceId), userId: { in: candidates } }, select: { userId: true } });

  const deliveries: NotificationJobData[] = [];
  for (const { userId } of members) {
    const last = await prisma.notification.findFirst({
      where: { recipientUserId: userId, type: "TASK_COMMENT", taskId: task.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { readAt: true },
    });
    // One per task until read.
    if (last && !last.readAt) continue;
    const readAt = last?.readAt?.getTime();
    const seen = readAt === undefined ? 0 : upTo.filter((item) => item.createdAt.getTime() <= readAt).length;
    deliveries.push({
      dedupeKey: `task-comment:${task.id}:${userId}:${seen}`,
      recipientUserId: userId,
      actorUserId: event.actorUserId,
      workspaceId: event.workspaceId,
      discussionId: null,
      commentId: null,
      taskId: task.id,
      type: "TASK_COMMENT",
      message: `${event.actorLabel} commented on ${task.name}.`,
      metadata: { taskId: task.id, taskKey: task.key, commentId: comment.id },
    });
  }
  return deliveries;
}
