import { prisma } from "../../db/prisma";
import type { NotificationJobData } from "../../queue/notification.queue";
import { formatKey } from "../../../lib/work/keys";
import type { TaskAssignedEvent } from "./events";
import { fullMemberWhere } from "../../enterprise/membership";

// TASK_ASSIGNED to the new assignee when it is not the actor (work FRD,
// FR-10), linking to the task; dedupe task-assigned:<taskId>:<assigneeId>:<minute>,
// so reassigning back and forth within a minute notifies once. Planned
// against the task as it is now: still theirs, and they are still a member
// (FR-77). A rule's or Commons' assignment has no actor and names itself.
export async function planTaskAssigned(event: TaskAssignedEvent): Promise<NotificationJobData[]> {
  if (event.assigneeId === event.actorUserId) return [];
  const [task, member] = await Promise.all([
    prisma.task.findUnique({ where: { id: event.taskId }, select: { workspaceId: true, number: true, title: true, assigneeId: true, workspace: { select: { taskPrefix: true } } } }),
    prisma.workspaceMember.findFirst({ where: fullMemberWhere(event.workspaceId, event.assigneeId), select: { userId: true } }),
  ]);
  if (!task || task.workspaceId !== event.workspaceId || task.assigneeId !== event.assigneeId || !member) return [];
  const key = formatKey(task.workspace.taskPrefix ?? "TASK", task.number);
  const minute = Math.floor(Date.parse(event.assignedAt ?? event.occurredAt) / 60_000);
  return [{
    dedupeKey: `task-assigned:${event.taskId}:${event.assigneeId}:${minute}`,
    recipientUserId: event.assigneeId,
    actorUserId: event.actorUserId,
    workspaceId: event.workspaceId,
    discussionId: null,
    commentId: null,
    taskId: event.taskId,
    type: "TASK_ASSIGNED",
    message: `${event.actorLabel} assigned you ${key}: ${task.title}`,
    metadata: { taskId: event.taskId, taskKey: key, title: task.title },
  }];
}
