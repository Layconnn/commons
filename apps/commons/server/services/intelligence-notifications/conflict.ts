import { prisma } from "../../db/prisma";
import type { NotificationJobData } from "../../queue/notification.queue";
import type { DecisionConflictEvent } from "./events";
import { fullMemberWhere } from "../../enterprise/membership";

// DECISION_CONFLICT to the candidate decision's owner, or its creator when it
// has no owner (FRD FR-41, FR-47): "A new proposal may contradict your
// decision "<question>"." linking to the new decision's Checks panel; dedupe
// conflict:<decisionId>:<candidateId>; never the actor, never a non-member.
// Asked for by afterDecisionChecked (server/intelligence/check-store.ts)
// after commit. Both decisions are read as they are now: the contradiction
// still stored and not dismissed, the candidate still decided, neither
// deleted. Preferences and levels are applied by planNotificationDeliveries
// afterwards (it counts as "involves me").
export async function planDecisionConflict(event: DecisionConflictEvent): Promise<NotificationJobData[]> {
  const check = await prisma.decisionCheck.findUnique({
    where: { decisionId_candidateId: { decisionId: event.decisionId, candidateId: event.candidateId } },
    select: {
      workspaceId: true, verdict: true, dismissedAt: true,
      decision: { select: { id: true, deletedAt: true } },
      candidate: { select: { id: true, question: true, status: true, ownerId: true, createdById: true, deletedAt: true } },
    },
  });
  if (!check || check.workspaceId !== event.workspaceId || check.verdict !== "CONTRADICTS" || check.dismissedAt) return [];
  const { decision, candidate } = check;
  if (decision.deletedAt || candidate.deletedAt || candidate.status !== "DECIDED") return [];
  const recipientUserId = candidate.ownerId ?? candidate.createdById;
  if (!recipientUserId || recipientUserId === event.actorUserId) return [];
  const member = await prisma.workspaceMember.findFirst({
    where: fullMemberWhere(event.workspaceId, recipientUserId),
    select: { userId: true },
  });
  if (!member) return [];
  return [{
    dedupeKey: `conflict:${decision.id}:${candidate.id}`,
    recipientUserId,
    actorUserId: event.actorUserId,
    workspaceId: event.workspaceId,
    discussionId: null,
    commentId: null,
    type: "DECISION_CONFLICT",
    message: `A new proposal may contradict your decision “${candidate.question}”.`,
    metadata: { decisionId: decision.id, candidateId: candidate.id, question: candidate.question },
  }];
}
