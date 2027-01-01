import { prisma } from "../../db/prisma";
import type { NotificationJobData } from "../../queue/notification.queue";
import type { DecisionDeliveredEvent } from "./events";
import { fullMemberWhere } from "../../enterprise/membership";

// DECISION_DELIVERED to the decision's owner, or its creator when it has no
// owner (work FRD, FR-23; F6.3): "All work for "<question>" is done. Record
// the outcome when it's time.", linking to the outcome review; dedupe
// delivered:<decisionId>:<deliveredAt>. Asked for by the DECISION_DELIVERED
// work event's handler (server/work/handlers/delivered.ts) after commit.
//
// The decision is read as it is now: still delivered at the same moment, not
// deleted, and the recipient still a member of its workspace. The owner is
// told even when they finished the last task themselves: the notification is
// a prompt to record the outcome, not news about who did the work.
export async function planDecisionDelivered(event: DecisionDeliveredEvent): Promise<NotificationJobData[]> {
  const decision = await prisma.decision.findUnique({
    where: { id: event.decisionId },
    select: { id: true, workspaceId: true, question: true, number: true, ownerId: true, createdById: true, deliveredAt: true, deletedAt: true },
  });
  if (!decision || decision.workspaceId !== event.workspaceId || decision.deletedAt || !decision.deliveredAt) return [];
  if (decision.deliveredAt.toISOString() !== event.deliveredAt) return [];
  const recipientUserId = decision.ownerId ?? decision.createdById;
  if (!recipientUserId) return [];
  const member = await prisma.workspaceMember.findFirst({
    where: fullMemberWhere(decision.workspaceId, recipientUserId),
    select: { userId: true },
  });
  if (!member) return [];
  return [{
    dedupeKey: `delivered:${decision.id}:${event.deliveredAt}`,
    recipientUserId,
    actorUserId: event.actorUserId,
    workspaceId: decision.workspaceId,
    discussionId: null,
    commentId: null,
    type: "DECISION_DELIVERED",
    message: `All work for “${decision.question}” is done. Record the outcome when it's time.`,
    metadata: { decisionId: decision.id, question: decision.question, deliveredAt: event.deliveredAt },
  }];
}
