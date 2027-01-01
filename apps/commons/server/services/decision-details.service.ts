import type {
  SetAssumptionsInput,
  SetBadgesInput,
  SetDatesInput,
  SetOwnerInput,
  SetTeamInput,
} from "@repo/validators/decision";

import { prisma } from "../db/prisma";
import { assertActiveTeam } from "../enterprise/teams";
import { AppError } from "../errors/app-error";
import { recordActivity } from "./activity.service";
import {
  actorLabel,
  futureDay,
  lockDecision,
  requireMutationMember,
  requireOwnerCandidate,
  revisionSnapshot,
  type Tx,
} from "./decision-record";
import { decisionService } from "./decision.service";
import { assertCanSteward } from "./workspace.permissions";

// Details stewards change on a proposal or a finalized decision (signature
// depth FRD, F7, FR-19 to FR-22, FR-26): confidence and reversibility,
// the owner, assumptions, and the revisit and outcome review dates. Unlike
// template fields and the matrix they stay editable after finalization; a
// superseded decision is history and keeps them as they were. Each change is
// one decision revision (FR-42) and one activity event in the same
// transaction (FR-39, NFR-2). Reviews are not asked again: these details are
// not what the proposal says.

type DetailChange = "assumptions" | "owner" | "dates" | "badges" | "team";

type Target = { workspaceId: string; decisionId: string; expectedVersion: number };

async function changeDetails(
  userId: string,
  input: Target,
  change: DetailChange,
  apply: (tx: Tx, current: { id: string; question: string; ownerId: string | null; teamId: string | null }) => Promise<Record<string, unknown>>,
) {
  await prisma.$transaction(async (tx) => {
    const role = await requireMutationMember(tx, input.workspaceId, userId);
    await lockDecision(tx, input.workspaceId, input.decisionId);
    const current = await tx.decision.findFirst({
      where: { id: input.decisionId, workspaceId: input.workspaceId, deletedAt: null },
      select: { id: true, question: true, status: true, version: true, createdById: true, ownerId: true, teamId: true },
    });
    if (!current) throw new AppError("NOT_FOUND", "Decision not found.");
    assertCanSteward(role, current, userId);
    if (current.status === "SUPERSEDED") throw new AppError("CONFLICT", "A replaced decision keeps its details as they were.");
    if (current.version !== input.expectedVersion) throw new AppError("CONFLICT", "Someone changed this decision. Reload to see their changes.");

    const summary = await apply(tx, current);
    const updated = await tx.decision.updateMany({
      where: { id: current.id, workspaceId: input.workspaceId, deletedAt: null, version: input.expectedVersion },
      data: { version: { increment: 1 } },
    });
    if (updated.count !== 1) throw new AppError("CONFLICT", "Someone changed this decision. Reload to see their changes.");

    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, username: true } });
    await tx.decisionRevision.create({
      data: {
        decisionId: current.id,
        version: input.expectedVersion + 1,
        action: "EDIT",
        actorUserId: userId,
        actorLabel: actorLabel(user),
        ...(await revisionSnapshot(tx, current.id)),
      },
    });
    await recordActivity(tx, {
      workspaceId: input.workspaceId,
      actorUserId: userId,
      actorLabel: actorLabel(user),
      kind: "DECISION_DETAILS_CHANGED",
      subjectType: "DECISION",
      subjectId: current.id,
      summary: { question: current.question, change, ...summary },
    });
  });
  return decisionService.getById(userId, input);
}

export const decisionDetailsService = {
  // The full list in order (FR-21): kept ids are updated, new ones added,
  // the rest removed. A state change stamps checkedAt.
  async setAssumptions(userId: string, input: SetAssumptionsInput) {
    return changeDetails(userId, input, "assumptions", async (tx, decision) => {
      const existing = await tx.decisionAssumption.findMany({
        where: { decisionId: decision.id },
        select: { id: true, state: true },
      });
      const byId = new Map(existing.map((item) => [item.id, item]));
      for (const item of input.assumptions) {
        if (item.id && !byId.has(item.id)) throw new AppError("BAD_REQUEST", "An assumption was removed meanwhile. Reload and try again.");
      }
      const keep = new Set(input.assumptions.flatMap((item) => (item.id ? [item.id] : [])));
      const removed = existing.filter((item) => !keep.has(item.id)).map((item) => item.id);
      if (removed.length) await tx.decisionAssumption.deleteMany({ where: { id: { in: removed }, decisionId: decision.id } });
      const now = new Date();
      for (const [position, item] of input.assumptions.entries()) {
        const note = item.note?.trim() ? item.note.trim() : null;
        const previous = item.id ? byId.get(item.id) : undefined;
        if (previous) {
          await tx.decisionAssumption.update({
            where: { id: previous.id },
            data: { position, text: item.text, state: item.state, note, ...(previous.state !== item.state ? { checkedAt: now } : {}) },
          });
        } else {
          await tx.decisionAssumption.create({
            data: { workspaceId: input.workspaceId, decisionId: decision.id, position, text: item.text, state: item.state, note, checkedAt: item.state === "FAILED" ? now : null },
          });
        }
      }
      return { count: input.assumptions.length, failed: input.assumptions.filter((item) => item.state === "FAILED").length };
    });
  },

  // Any current member can own a decision (FR-20).
  async setOwner(userId: string, input: SetOwnerInput) {
    return changeDetails(userId, input, "owner", async (tx, decision) => {
      await requireOwnerCandidate(tx, input.workspaceId, input.ownerId);
      const owner = await tx.user.findUniqueOrThrow({ where: { id: input.ownerId }, select: { name: true, username: true } });
      await tx.decision.update({ where: { id: decision.id }, data: { ownerId: input.ownerId } });
      return { ownerId: input.ownerId, owner: actorLabel(owner), previousOwnerId: decision.ownerId };
    });
  },

  // The owning team (H7 FR-12): an active team of the workspace, or none.
  async setTeam(userId: string, input: SetTeamInput) {
    return changeDetails(userId, input, "team", async (tx, decision) => {
      const teamId = (await assertActiveTeam(tx, input.workspaceId, input.teamId)) ?? null;
      await tx.decision.update({ where: { id: decision.id }, data: { teamId } });
      const team = teamId ? await tx.team.findUniqueOrThrow({ where: { id: teamId }, select: { handle: true } }) : null;
      return { teamId, team: team?.handle ?? null, previousTeamId: decision.teamId };
    });
  },

  // Revisit and outcome review dates (FR-22, FR-26); null clears one.
  async setDates(userId: string, input: SetDatesInput) {
    const revisitAt = futureDay(input.revisitAt);
    const outcomeReviewAt = futureDay(input.outcomeReviewAt);
    return changeDetails(userId, input, "dates", async (tx, decision) => {
      await tx.decision.update({ where: { id: decision.id }, data: { revisitAt, outcomeReviewAt } });
      const day = (value: Date | null | undefined) => (value === undefined ? undefined : value?.toISOString().slice(0, 10) ?? null);
      return { revisitAt: day(revisitAt), outcomeReviewAt: day(outcomeReviewAt) };
    });
  },

  // Confidence and reversibility badges (FR-19); null clears one.
  async setBadges(userId: string, input: SetBadgesInput) {
    return changeDetails(userId, input, "badges", async (tx, decision) => {
      await tx.decision.update({ where: { id: decision.id }, data: { confidence: input.confidence, reversibility: input.reversibility } });
      return { confidence: input.confidence, reversibility: input.reversibility };
    });
  },
};
