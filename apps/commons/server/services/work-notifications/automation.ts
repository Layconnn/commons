import { ACTOR_SYSTEM } from "../../../lib/work/labels";
import { prisma } from "../../db/prisma";
import type { NotificationJobData } from "../../queue/notification.queue";
import type { AutomationNotifyEvent } from "./events";
import { notifiedTask } from "./task-ref";
import { fullMemberWhere } from "../../enterprise/membership";

// AUTOMATION_NOTIFY from a rule's notify action, or to managers when a rule
// is turned off or the hourly limit is reached (work FRD, FR-65, FR-67);
// dedupe auto:<runId>:<userId>. The notification reads "Commons automation
// · <rule>: <message>" (FR-70) and opens the task, the decision, or (for
// managers' notices) the rule. Recipients are filtered to current members of
// the workspace (FR-77); a task deleted before the job runs is left out of
// the link, not the message.
export async function planAutomationNotify(event: AutomationNotifyEvent): Promise<NotificationJobData[]> {
  const ids = [...new Set(event.recipientUserIds)];
  if (!ids.length) return [];
  const members = await prisma.workspaceMember.findMany({ where: { ...fullMemberWhere(event.workspaceId), userId: { in: ids } }, select: { userId: true } });
  if (!members.length) return [];
  const task = event.taskId ? await notifiedTask(event.taskId, event.workspaceId) : null;
  const decision = event.decisionId
    ? await prisma.decision.findFirst({ where: { id: event.decisionId, workspaceId: event.workspaceId, deletedAt: null }, select: { id: true } })
    : null;
  // Commons' own notices to managers (a rule turned off, the hourly limit) say it all themselves.
  const message = event.actorLabel === ACTOR_SYSTEM ? event.message : `${event.actorLabel}: ${event.message}`;
  return members.map(({ userId }) => ({
    dedupeKey: `auto:${event.runId}:${userId}`,
    recipientUserId: userId,
    actorUserId: null,
    workspaceId: event.workspaceId,
    discussionId: null,
    commentId: null,
    taskId: task?.id ?? null,
    type: "AUTOMATION_NOTIFY" as const,
    message: message.length > 500 ? `${message.slice(0, 499)}…` : message,
    metadata: {
      automationId: event.automationId,
      ...(task ? { taskKey: task.key } : {}),
      ...(decision ? { decisionId: decision.id } : {}),
    },
  }));
}
