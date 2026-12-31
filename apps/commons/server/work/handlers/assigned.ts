import { prisma } from "../../db/prisma";
import { memberLabel } from "../../services/activity.service";
import { notificationService } from "../../services/notification.service";
import { ACTOR_SYSTEM, ruleActorLabel } from "../../../lib/work/labels";
import type { WorkEventRecord } from "../events";

// A task got an assignee (work FRD, FR-10): on creation (TASK_CREATED with
// payload.assigneeId) or a change (TASK_ASSIGNED, payload.to), by a member,
// a rule or Commons. Asks for the assignee's notification after commit;
// nobody is told about assigning themselves. planTaskAssigned checks the
// task as it is when planned, and its dedupe key (the event's minute) makes a
// retried event notify once.
export async function assignedNotificationHandler(event: WorkEventRecord): Promise<void> {
  const assigneeId = event.kind === "TASK_ASSIGNED" ? event.payload.to : event.kind === "TASK_CREATED" ? event.payload.assigneeId : null;
  const taskId = event.taskIds[0];
  if (typeof assigneeId !== "string" || !taskId || assigneeId === event.actorId) return;
  let actorLabel = ACTOR_SYSTEM;
  if (event.actorId) actorLabel = await memberLabel(prisma, event.actorId);
  else if (event.ruleId) {
    const rule = await prisma.automation.findUnique({ where: { id: event.ruleId }, select: { name: true } });
    if (rule) actorLabel = ruleActorLabel(rule.name);
  }
  await notificationService.enqueueWorkEvent({
    kind: "task_assigned",
    requestId: `work-event:${event.id}`,
    actorUserId: event.actorId,
    actorLabel,
    workspaceId: event.workspaceId,
    taskId,
    assigneeId,
    assignedAt: event.createdAt.toISOString(),
  });
}
