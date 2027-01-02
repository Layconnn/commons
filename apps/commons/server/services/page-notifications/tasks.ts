import { prisma } from "../../db/prisma";
import { readersAmong } from "../../pages/page.access";
import type { NotificationJobData } from "../../queue/notification.queue";
import { activityActorLabel } from "../activity.service";
import type { PageTasksAssignedEvent } from "./events";

// PAGE_TASK_ASSIGNED when an action item is first assigned to a member who can
// read the page (knowledge FRD, FR-69); dedupe page-task:<taskId>:<assigneeId>.
// Derive sends the event once per new owner (PageTask.notifiedAssigneeId); here
// each item is checked again as it is now: still theirs, still open, and not
// assigned by the owner themselves.
export async function planPageTasks(event: PageTasksAssignedEvent): Promise<NotificationJobData[]> {
  if (!event.tasks.length) return [];
  const [tasks, page, actor] = await Promise.all([
    prisma.pageTask.findMany({
      where: { id: { in: event.tasks.map((task) => task.taskId) }, pageId: event.pageId },
      select: { id: true, blockId: true, assigneeId: true, checked: true },
    }),
    prisma.page.findUnique({ where: { id: event.pageId }, select: { title: true, workspaceId: true } }),
    prisma.user.findUnique({ where: { id: event.actorUserId }, select: { name: true, username: true } }),
  ]);
  if (!page || page.workspaceId !== event.workspaceId) return [];
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const wanted = event.tasks.filter((task) => {
    const current = byId.get(task.taskId);
    return current && !current.checked && current.assigneeId === task.assigneeId && task.assigneeId !== event.actorUserId;
  });
  if (!wanted.length) return [];
  const readers = new Set(await readersAmong(prisma, event.pageId, wanted.map((task) => task.assigneeId)));
  const who = actor ? activityActorLabel(actor) : "Someone";
  const title = page.title.trim() || "Untitled";
  return wanted.filter((task) => readers.has(task.assigneeId)).map((task) => ({
    dedupeKey: `page-task:${task.taskId}:${task.assigneeId}`,
    recipientUserId: task.assigneeId,
    actorUserId: event.actorUserId,
    workspaceId: event.workspaceId,
    discussionId: null,
    commentId: null,
    pageId: event.pageId,
    type: "PAGE_TASK_ASSIGNED" as const,
    message: `${who} assigned you an action item in “${title}”.`,
    metadata: { pageId: event.pageId, taskId: task.taskId, blockId: byId.get(task.taskId)!.blockId },
  }));
}
