import { prisma } from "../../db/prisma";
import { memberLabel } from "../../services/activity.service";
import { notificationService } from "../../services/notification.service";
import { ACTOR_SYSTEM, ruleActorLabel } from "../../../lib/work/labels";
import type { WorkEventRecord } from "../events";

// A decision became delivered (work FRD, FR-23): ask for the owner's
// notification after commit. recomputeDelivery wrote the event in the same
// transaction as deliveredAt; a decision reopened since (deliveredAt cleared
// or changed) is not announced. planDecisionDelivered picks the recipient;
// its dedupe key makes a retried event notify once.
export async function deliveredNotificationHandler(event: WorkEventRecord): Promise<void> {
  if (event.kind !== "DECISION_DELIVERED" || !event.decisionId) return;
  const decision = await prisma.decision.findUnique({ where: { id: event.decisionId }, select: { workspaceId: true, deliveredAt: true } });
  const deliveredAt = typeof event.payload.deliveredAt === "string" ? event.payload.deliveredAt : null;
  if (!decision?.deliveredAt || !deliveredAt || decision.deliveredAt.toISOString() !== deliveredAt) return;
  let actorLabel = ACTOR_SYSTEM;
  if (event.actorId) actorLabel = await memberLabel(prisma, event.actorId);
  else if (event.ruleId) {
    const rule = await prisma.automation.findUnique({ where: { id: event.ruleId }, select: { name: true } });
    if (rule) actorLabel = ruleActorLabel(rule.name);
  }
  await notificationService.enqueueWorkEvent({
    kind: "decision_delivered",
    actorUserId: event.actorId,
    actorLabel,
    workspaceId: decision.workspaceId,
    decisionId: event.decisionId,
    deliveredAt,
  });
}
