import type {
  FollowThroughHistoryInput,
  RecordOutcomeInput,
  RecordRevisitInput,
} from "@repo/validators/follow-through";

import { premiseNumber } from "../../lib/premises/name";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { recordActivity } from "./activity.service";
import { reminderPrefix } from "./decision-reminders.service";
import {
  actorLabel,
  futureDay,
  lockDecision,
  requireMutationMember,
  revisionSnapshot,
  type AssumptionSnapshot,
  type Tx,
} from "./decision-record";
import { decisionService } from "./decision.service";
import { canRecordFollowThrough } from "./workspace.permissions";
import { hasFullMember } from "../enterprise/membership";

// Revisits and outcome reviews (signature depth FRD, F8, F9, FR-24, FR-25,
// FR-28). The owner or a manager records them. Each one updates the decision
// (assumption states, the revisit or outcome review date), so it is a
// decision revision (FR-42) with one activity event in the same transaction
// (FR-39, NFR-2); the revisit or outcome row keeps what was recorded. The
// reminder for the answered date is marked read, so Needs you and the Inbox
// clear at once (FR-24, FR-28).

type Target = { workspaceId: string; decisionId: string; expectedVersion: number };

type Current = {
  id: string;
  question: string;
  status: "PROPOSED" | "DECIDED" | "SUPERSEDED";
  version: number;
  ownerId: string | null;
  revisitAt: Date | null;
  outcomeReviewAt: Date | null;
};

const day = (value: Date | null | undefined) => value?.toISOString().slice(0, 10) ?? null;

async function loadForFollowThrough(tx: Tx, userId: string, input: Target, what: string): Promise<Current> {
  const role = await requireMutationMember(tx, input.workspaceId, userId);
  await lockDecision(tx, input.workspaceId, input.decisionId);
  const current = await tx.decision.findFirst({
    where: { id: input.decisionId, workspaceId: input.workspaceId, deletedAt: null },
    select: { id: true, question: true, status: true, version: true, ownerId: true, revisitAt: true, outcomeReviewAt: true },
  });
  if (!current) throw new AppError("NOT_FOUND", "Decision not found.");
  if (!canRecordFollowThrough(role, current, userId)) {
    throw new AppError("FORBIDDEN", `Only the decision's owner or a workspace manager can record ${what}.`);
  }
  if (current.status === "SUPERSEDED") throw new AppError("CONFLICT", "A replaced decision is history; follow up on the decision that replaced it.");
  if (current.version !== input.expectedVersion) throw new AppError("CONFLICT", "Someone changed this decision. Reload to see their changes.");
  return current;
}

// Bumps the version and writes the revision after the change.
async function commitChange(tx: Tx, userId: string, input: Target, label: string) {
  const updated = await tx.decision.updateMany({
    where: { id: input.decisionId, workspaceId: input.workspaceId, deletedAt: null, version: input.expectedVersion },
    data: { version: { increment: 1 } },
  });
  if (updated.count !== 1) throw new AppError("CONFLICT", "Someone changed this decision. Reload to see their changes.");
  await tx.decisionRevision.create({
    data: {
      decisionId: input.decisionId,
      version: input.expectedVersion + 1,
      action: "EDIT",
      actorUserId: userId,
      actorLabel: label,
      ...(await revisionSnapshot(tx, input.decisionId)),
    },
  });
}

// Marks the decision's unread reminders of one kind read, for whoever got
// them (the owner may have changed since).
async function clearReminders(tx: Tx, decisionId: string, kind: "revisit" | "outcome", now: Date) {
  const type = kind === "revisit" ? "REVISIT_DUE" : "OUTCOME_REVIEW_DUE";
  const where = { type, readAt: null, dedupeKey: { startsWith: reminderPrefix(kind, decisionId) } } as const;
  const recipients = await tx.notification.findMany({ where, select: { recipientUserId: true } });
  if (!recipients.length) return;
  await tx.notification.updateMany({ where, data: { readAt: now } });
  for (const recipient of new Set(recipients.map((row) => row.recipientUserId))) emitLive({ k: "notification.read", u: recipient });
}

export const followThroughService = {
  // Every current assumption is marked Holds or Failed; the choice sets the
  // next revisit date (KEEP_NEXT), clears it (KEEP_DONE), or clears it before
  // the steward supersedes the decision (SUPERSEDE, finalized decisions only).
  async recordRevisit(userId: string, input: RecordRevisitInput) {
    const now = new Date();
    const nextAt = input.choice === "KEEP_NEXT" ? futureDay(input.nextAt, now) ?? null : null;
    await prisma.$transaction(async (tx) => {
      const current = await loadForFollowThrough(tx, userId, input, "a revisit");
      if (input.choice === "SUPERSEDE" && current.status !== "DECIDED") {
        throw new AppError("BAD_REQUEST", "Only a finalized decision can be superseded. Keep it, or edit the proposal.");
      }
      const existing = await tx.decisionAssumption.findMany({
        where: { decisionId: current.id },
        orderBy: { position: "asc" },
        select: { id: true, text: true, state: true, note: true, premiseId: true, premise: { select: { number: true } } },
      });
      const marked = new Map(input.assumptions.map((item) => [item.id, item]));
      if (marked.size !== input.assumptions.length || marked.size !== existing.length || existing.some((item) => !marked.has(item.id))) {
        throw new AppError("CONFLICT", "The assumptions changed meanwhile. Reload and mark each one again.");
      }
      const snapshot: AssumptionSnapshot[] = [];
      for (const item of existing) {
        const mark = marked.get(item.id)!;
        // A linked reason follows its premise: a revisit shows it and leaves it
        // as it is, with what was said about it (Public Premises FR-30).
        if (item.premiseId) {
          if (mark.state !== item.state) throw new AppError("BAD_REQUEST", `“${item.text}” follows ${premiseNumber(item.premise!.number)}, so its state can't be set by hand.`);
          snapshot.push({ id: item.id, text: item.text, state: item.state, note: item.note });
          continue;
        }
        const note = mark.note?.trim() ? mark.note.trim() : null;
        await tx.decisionAssumption.update({ where: { id: item.id }, data: { state: mark.state, note, checkedAt: now, acknowledgedAt: null, failedByChangeId: null } });
        snapshot.push({ id: item.id, text: item.text, state: mark.state, note });
      }
      await tx.decision.update({ where: { id: current.id }, data: { revisitAt: nextAt } });

      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, username: true } });
      const label = actorLabel(user);
      await commitChange(tx, userId, input, label);
      await tx.decisionRevisit.create({
        data: {
          workspaceId: input.workspaceId, decisionId: current.id, actorId: userId, actorLabel: label,
          dueAt: current.revisitAt, nextAt, choice: input.choice, assumptions: snapshot, createdAt: now,
        },
      });
      await recordActivity(tx, {
        workspaceId: input.workspaceId,
        actorUserId: userId,
        actorLabel: label,
        kind: "DECISION_REVISITED",
        subjectType: "DECISION",
        subjectId: current.id,
        summary: {
          question: current.question, choice: input.choice, dueAt: day(current.revisitAt), nextAt: day(nextAt),
          failed: snapshot.filter((item) => item.state === "FAILED").length,
        },
      });
      await clearReminders(tx, current.id, "revisit", now);
    });
    return decisionService.getById(userId, input);
  },

  // The result, what was learned and the next step (FR-28). TOO_EARLY moves
  // the outcome review to the new date; anything else clears it. REVISIT sets
  // the revisit date; SUPERSEDE leaves the replacement to the steward.
  async recordOutcome(userId: string, input: RecordOutcomeInput) {
    const now = new Date();
    const nextAt = input.nextAt ? futureDay(input.nextAt, now) ?? null : null;
    await prisma.$transaction(async (tx) => {
      const current = await loadForFollowThrough(tx, userId, input, "an outcome review");
      if (current.status !== "DECIDED") throw new AppError("CONFLICT", "Only a finalized decision has an outcome to review.");
      const outcomeReviewAt = input.result === "TOO_EARLY" ? nextAt : null;
      const revisitAt = input.nextStep === "REVISIT" ? nextAt : current.revisitAt;
      await tx.decision.update({ where: { id: current.id }, data: { outcomeReviewAt, revisitAt } });

      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, username: true } });
      const label = actorLabel(user);
      await commitChange(tx, userId, input, label);
      const learning = input.learning?.trim() ? input.learning.trim() : null;
      await tx.decisionOutcome.create({
        data: {
          workspaceId: input.workspaceId, decisionId: current.id, actorId: userId, actorLabel: label,
          result: input.result, learning, nextStep: input.nextStep, nextAt, createdAt: now,
        },
      });
      await recordActivity(tx, {
        workspaceId: input.workspaceId,
        actorUserId: userId,
        actorLabel: label,
        kind: "DECISION_OUTCOME_REVIEWED",
        subjectType: "DECISION",
        subjectId: current.id,
        summary: { question: current.question, result: input.result, nextStep: input.nextStep, nextAt: day(nextAt) },
      });
      await clearReminders(tx, current.id, "outcome", now);
    });
    return decisionService.getById(userId, input);
  },

  // Earlier revisits and outcome reviews, newest first (FR-24, FR-28). Any
  // member who can read the decision.
  async history(userId: string, input: FollowThroughHistoryInput) {
    const decision = await prisma.decision.findFirst({
      where: { id: input.decisionId, workspaceId: input.workspaceId, deletedAt: null, workspace: { members: hasFullMember(userId) } },
      select: { id: true },
    });
    if (!decision) throw new AppError("NOT_FOUND", "Decision not found.");
    const [revisits, outcomes] = await Promise.all([
      prisma.decisionRevisit.findMany({
        where: { decisionId: decision.id },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 50,
        select: { id: true, actorLabel: true, dueAt: true, nextAt: true, choice: true, assumptions: true, createdAt: true },
      }),
      prisma.decisionOutcome.findMany({
        where: { decisionId: decision.id },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 50,
        select: { id: true, actorLabel: true, result: true, learning: true, nextStep: true, nextAt: true, createdAt: true },
      }),
    ]);
    return {
      revisits: revisits.map((revisit) => ({
        ...revisit,
        choice: revisit.choice as RecordRevisitInput["choice"],
        assumptions: readAssumptions(revisit.assumptions),
      })),
      outcomes: outcomes.map((outcome) => ({ ...outcome, nextStep: outcome.nextStep as RecordOutcomeInput["nextStep"] })),
    };
  },
};

function readAssumptions(value: unknown): AssumptionSnapshot[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): AssumptionSnapshot[] => {
    if (!item || typeof item !== "object") return [];
    const { id, text, state, note } = item as Record<string, unknown>;
    if (typeof id !== "string" || typeof text !== "string" || (state !== "HOLDING" && state !== "FAILED")) return [];
    return [{ id, text, state, note: typeof note === "string" ? note : null }];
  });
}
