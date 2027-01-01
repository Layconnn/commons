import type { DecisionCheckChoiceInput } from "@repo/validators/intelligence";
import type { Prisma } from "../../app/generated/prisma/client";

import { CHECK_CHOICE_TTL_MS } from "../../lib/ai/limits";
import { interruptingVerdicts, replaceTarget } from "../../lib/intelligence/checks";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { captureError } from "../observability/sentry";
import { linkDecisionsTx } from "../services/decision-link.service";
import { notificationService } from "../services/notification.service";
import { isCheckTicket, questionHash, storeChecks, type CheckTicket } from "./check.service";
import { fullMemberWhere } from "../enterprise/membership";

// A check dialog's choice, applied when a decision is proposed or finalized
// (H6 TDD, Features, row 6; FRD FR-37, FR-39, FR-41). decisionService.create
// and finalize call this inside their transaction with the check the client
// sent (or null), and run what it returns after commit. With a check: the
// ticket must be the actor's, this workspace's, for this decision's question
// and under 15 minutes old (anything else is ignored, so the decision saves
// as "Not checked"); its verdicts are stored for the decision's version and
// the choice applied (link: CONFLICTS_WITH through linkDecisionsTx, with its
// activity event; anyway: acknowledged; replace: nothing here, the client
// opens the supersede flow after finalize). Contradictions of decided
// decisions that stand are announced to their owners (DECISION_CONFLICT).

type Db = Prisma.TransactionClient;

export type CheckedDecision = {
  id: string;
  workspaceId: string;
  version: number;
  status: "PROPOSED" | "DECIDED" | "SUPERSEDED";
  question: string;
};

export type CheckActor = { userId: string; label: string };

// What to run after commit: the conflict notifications.
export type AfterCheck = () => Promise<void>;

const nothing: AfterCheck = async () => undefined;

async function readTicket(tx: Db, decision: CheckedDecision, check: DecisionCheckChoiceInput, actor: CheckActor, now: Date): Promise<CheckTicket | null> {
  const row = await tx.aiCache.findFirst({
    where: {
      id: check.checkId, workspaceId: decision.workspaceId, userId: actor.userId, feature: "CHECK",
      expiresAt: { gt: now }, createdAt: { gt: new Date(now.getTime() - CHECK_CHOICE_TTL_MS) },
    },
    select: { output: true },
  });
  if (!row || !isCheckTicket(row.output)) return null;
  const ticket = row.output;
  // Proposing checks a draft; finalizing checks the saved proposal.
  const expected = decision.status === "PROPOSED" ? null : decision.id;
  if (ticket.decisionId !== expected) return null;
  if (ticket.questionHash !== questionHash(decision.question)) return null;
  return ticket;
}

// Contradictions of decided decisions that stand (FR-41): not dismissed,
// not linked as conflicting, not the one being replaced, not yet announced.
async function planConflicts(tx: Db, decision: CheckedDecision, actor: CheckActor, skip: ReadonlySet<string>, now: Date): Promise<AfterCheck> {
  const rows = await tx.decisionCheck.findMany({
    where: {
      decisionId: decision.id, verdict: "CONTRADICTS", dismissedAt: null, notifiedAt: null,
      candidate: { status: "DECIDED", deletedAt: null },
    },
    select: { id: true, candidateId: true },
  });
  const pending = rows.filter((row) => !skip.has(row.candidateId));
  if (!pending.length) return nothing;
  const ids = pending.map((row) => row.candidateId);
  const links = await tx.decisionLink.findMany({
    where: {
      workspaceId: decision.workspaceId, type: "CONFLICTS_WITH",
      OR: [{ fromId: decision.id, toId: { in: ids } }, { toId: decision.id, fromId: { in: ids } }],
    },
    select: { fromId: true, toId: true },
  });
  const linked = new Set(links.map((link) => (link.fromId === decision.id ? link.toId : link.fromId)));
  const standing = pending.filter((row) => !linked.has(row.candidateId));
  if (!standing.length) return nothing;
  await tx.decisionCheck.updateMany({ where: { id: { in: standing.map((row) => row.id) } }, data: { notifiedAt: now } });
  return async () => {
    for (const row of standing) {
      try {
        await notificationService.enqueueIntelligenceEvent({
          kind: "decision_conflict", actorUserId: actor.userId, actorLabel: actor.label, workspaceId: decision.workspaceId,
          decisionId: decision.id, candidateId: row.candidateId,
        });
      } catch (error) {
        // The decision is saved; a lost notice is reported, never thrown.
        captureError(error, { area: "decision-conflict", decisionId: decision.id });
      }
    }
  };
}

export async function afterDecisionChecked(
  tx: Prisma.TransactionClient,
  decision: CheckedDecision,
  check: DecisionCheckChoiceInput | null,
  actor: CheckActor,
  now = new Date(),
): Promise<AfterCheck> {
  if (!check) {
    // Finalizing changes no content, so a check of the proposal's last
    // version still holds (FR-37: no second check); contradictions found
    // then and still standing are announced now (FR-41).
    if (decision.status !== "DECIDED") return nothing;
    const carried = await tx.$executeRaw`
      UPDATE "Decision" SET "checkedVersion" = ${decision.version}
      WHERE "id" = ${decision.id} AND "checkedVersion" = ${decision.version - 1}
    `;
    if (!carried) return nothing;
    await tx.decisionCheck.updateMany({ where: { decisionId: decision.id, decisionVersion: decision.version - 1 }, data: { decisionVersion: decision.version } });
    emitLive({ k: "decision.checked", w: decision.workspaceId, x: decision.id, by: actor.userId });
    return planConflicts(tx, decision, actor, new Set(), now);
  }

  const ticket = await readTicket(tx, decision, check, actor, now);
  if (!ticket) return nothing;
  await storeChecks(tx, decision, ticket.verdicts, ticket.candidates, { usageId: null, now });

  // In the ticket's order, as the dialog showed them.
  const stored = await tx.decisionCheck.findMany({ where: { decisionId: decision.id }, select: { id: true, candidateId: true, candidate: { select: { status: true } } } });
  const byCandidate = new Map(stored.map((row) => [row.candidateId, row]));
  const verdicts = ticket.verdicts.flatMap((item) => {
    const row = byCandidate.get(item.candidateId);
    return row ? [{ id: row.id, verdict: item.verdict, candidate: { id: item.candidateId, status: row.candidate.status } }] : [];
  });
  const interrupting = interruptingVerdicts(verdicts);
  const skip = new Set<string>();
  if (check.choice === "link") {
    const member = await tx.workspaceMember.findFirst({ where: fullMemberWhere(decision.workspaceId, actor.userId), select: { role: true } });
    for (const item of member ? interrupting : []) {
      try {
        await linkDecisionsTx(tx, { workspaceId: decision.workspaceId, fromId: decision.id, toId: item.candidate.id, type: "CONFLICTS_WITH", userId: actor.userId, role: member!.role, label: actor.label });
      } catch (error) {
        // Already linked, or the actor can't steward either side: the
        // decision still saves (these refusals come before any write).
        if (!(error instanceof AppError)) throw error;
      }
    }
  } else {
    // "Propose anyway" records the verdicts as acknowledged; a replacement
    // is chosen in the supersede flow after finalize (FR-39).
    if (interrupting.length) {
      await tx.decisionCheck.updateMany({ where: { id: { in: interrupting.map((item) => item.id) } }, data: { acknowledgedAt: now, acknowledgedById: actor.userId } });
    }
    if (check.choice === "replace" && decision.status === "DECIDED") {
      const target = replaceTarget(verdicts);
      if (target) skip.add(target.candidate.id);
    }
  }
  emitLive({ k: "decision.checked", w: decision.workspaceId, x: decision.id, by: actor.userId });
  return planConflicts(tx, decision, actor, skip, now);
}
