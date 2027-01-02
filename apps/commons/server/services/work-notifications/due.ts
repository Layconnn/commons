import { prisma } from "../../db/prisma";
import type { NotificationJobData } from "../../queue/notification.queue";
import { formatKey } from "../../../lib/work/keys";
import { isOpen } from "../../../lib/work/statuses";
import type { TaskDueEvent } from "./events";
import { fullMemberWhere } from "../../enterprise/membership";

// TASK_DUE on the due day after 08:00 in the assignee's zone (work FRD,
// FR-11), for a task still open, still theirs and still due that day, to a
// current member (FR-77); dedupe task-due:<taskId>:<day>, so one per due
// date however often the sweep runs. From Commons: there is no actor.
export async function planTaskDue(event: TaskDueEvent): Promise<NotificationJobData[]> {
  const [task, member] = await Promise.all([
    prisma.task.findUnique({ where: { id: event.taskId }, select: { workspaceId: true, number: true, title: true, status: true, assigneeId: true, dueOn: true, workspace: { select: { taskPrefix: true } } } }),
    prisma.workspaceMember.findFirst({ where: fullMemberWhere(event.workspaceId, event.assigneeId), select: { userId: true } }),
  ]);
  if (!task || !member || task.workspaceId !== event.workspaceId || task.assigneeId !== event.assigneeId || !isOpen(task.status)) return [];
  if (task.dueOn?.toISOString().slice(0, 10) !== event.day) return [];
  const key = formatKey(task.workspace.taskPrefix ?? "TASK", task.number);
  return [{
    dedupeKey: `task-due:${event.taskId}:${event.day}`,
    recipientUserId: event.assigneeId,
    actorUserId: null,
    workspaceId: event.workspaceId,
    discussionId: null,
    commentId: null,
    taskId: event.taskId,
    type: "TASK_DUE",
    message: `${key} is due today: ${task.title}`,
    metadata: { taskId: event.taskId, taskKey: key, title: task.title, dueOn: event.day },
  }];
}
