import { prisma } from "../../db/prisma";
import type { NotificationJobData } from "../../queue/notification.queue";
import type { TaskMentionsEvent } from "./events";
import { notifiedTask } from "./task-ref";
import { fullMemberWhere } from "../../enterprise/membership";

// TASK_MENTION for each member newly mentioned in a description or comment
// (work FRD, FR-12), never the author; dedupe task-mention:<taskId>:<source id>:<userId>.
//
// The service sends only the members a change newly mentions; the dedupe key
// keeps a mention removed and written again from notifying twice. Recipients
// are filtered to current members of the workspace (FR-77). A comment
// deleted before the job runs notifies nobody. Preferences are applied by the
// caller, like every planner.
export async function planTaskMentions(event: TaskMentionsEvent): Promise<NotificationJobData[]> {
  const candidates = [...new Set(event.userIds)].filter((userId) => userId !== event.actorUserId);
  if (!candidates.length) return [];
  const task = await notifiedTask(event.taskId, event.workspaceId);
  if (!task) return [];
  if (event.source.kind === "comment") {
    const comment = await prisma.taskComment.findFirst({ where: { id: event.source.id, taskId: task.id }, select: { deletedAt: true } });
    if (!comment || comment.deletedAt) return [];
  }
  const members = await prisma.workspaceMember.findMany({ where: { ...fullMemberWhere(event.workspaceId), userId: { in: candidates } }, select: { userId: true } });
  const where = event.source.kind === "comment" ? `a comment on ${task.name}` : task.name;
  return members.map(({ userId }) => ({
    dedupeKey: `task-mention:${task.id}:${event.source.id}:${userId}`,
    recipientUserId: userId,
    actorUserId: event.actorUserId,
    workspaceId: event.workspaceId,
    discussionId: null,
    commentId: null,
    taskId: task.id,
    type: "TASK_MENTION" as const,
    message: `${event.actorLabel} mentioned ${event.viaTeams?.[userId] ? `@${event.viaTeams[userId]}` : "you"} in ${where}.`,
    metadata: { taskId: task.id, taskKey: task.key, ...(event.source.kind === "comment" ? { commentId: event.source.id } : {}) },
  }));
}
