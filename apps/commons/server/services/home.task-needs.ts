import { formatKey } from "../../lib/work/keys";
import { OPEN_STATUSES } from "../../lib/work/statuses";
import { prisma } from "../db/prisma";
import { activityActorLabel } from "./activity.service";
import type { NeedItem, NeedProvider } from "./home.service";
import { hasFullMember } from "../enterprise/membership";

// "Needs you" items for tasks (work FRD, FR-11): the member's open tasks due
// today or overdue in their time zone, across their workspaces, as TASK
// items with taskId and taskKey set, ranked with the other due items by due
// date. They leave when the task is closed (Done here, on the task, or by a
// rule), moved or reassigned. The card names whoever assigned it (the latest
// TASK_ASSIGNED notification's actor), or else the task's creator.
const LIMIT = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

function dueText(dueOn: Date, today: Date): string {
  const days = Math.round((today.getTime() - dueOn.getTime()) / DAY_MS);
  if (days <= 0) return "Due today";
  return days === 1 ? "Overdue by 1 day" : `Overdue by ${days} days`;
}

export const taskNeeds: NeedProvider = async ({ userId, today }) => {
  const rows = await prisma.task.findMany({
    where: {
      assigneeId: userId,
      status: { in: [...OPEN_STATUSES] },
      dueOn: { lte: today },
      workspace: { members: hasFullMember(userId) },
    },
    orderBy: [{ dueOn: "asc" }, { number: "asc" }],
    take: LIMIT,
    select: { id: true, number: true, title: true, dueOn: true, createdByLabel: true, workspace: { select: { id: true, name: true, taskPrefix: true } } },
  });
  if (!rows.length) return [];
  const notices = await prisma.notification.findMany({
    where: { recipientUserId: userId, type: "TASK_ASSIGNED", taskId: { in: rows.map((row) => row.id) } },
    orderBy: { createdAt: "desc" },
    select: { taskId: true, actor: { select: { name: true, username: true } } },
  });
  const actorByTask = new Map<string, string | null>();
  for (const notice of notices) {
    if (notice.taskId && !actorByTask.has(notice.taskId)) actorByTask.set(notice.taskId, notice.actor ? activityActorLabel(notice.actor) : null);
  }
  return rows.map((row): NeedItem => {
    const key = formatKey(row.workspace.taskPrefix ?? "TASK", row.number);
    return {
      id: `task:${row.id}`,
      kind: "TASK",
      workspace: { id: row.workspace.id, name: row.workspace.name },
      title: row.title,
      // Without a notification (they assigned it themselves), its creator.
      actor: actorByTask.get(row.id) ?? row.createdByLabel,
      discussionId: null,
      decisionId: null,
      pageId: null,
      taskId: row.id,
      taskKey: key,
      at: row.dueOn!,
      notificationId: null,
      excerpt: `${key} · ${dueText(row.dueOn!, today)}`,
      outcome: null,
      rationale: null,
      reviews: null,
      decisionVersion: null,
      replyToCommentId: null,
    };
  });
};
