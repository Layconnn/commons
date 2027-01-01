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
import { entriesForSave, givenAnswers, saveReasons, syncNotices, type Actor } from "../premises/writing";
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

type Current = { id: string; question: string; status: "PROPOSED" | "DECIDED"; ownerId: string | null; teamId: string | null };

async function changeDetails(
  userId: string,
  input: Target,
  change: DetailChange,
  apply: (tx: Tx, current: Current, actor: Actor) => Promise<Record<string, unknown>>,
) {
  await saveDetails(userId, input, change, apply);
  return decisionService.getById(userId, input);
}

// The change itself, for whoever needs only the new version. apply answers
// null when nothing that a revision holds has changed: then the version stays,
// so an edit that someone has open is not turned away.
export async function saveDetails(
  userId: string,
  input: Target,
  change: DetailChange,
  apply: (tx: Tx, current: Current, actor: Actor) => Promise<Record<string, unknown> | null>,
): Promise<{ version: number }> {
  return prisma.$transaction(async (tx) => {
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

    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, username: true } });
    const summary = await apply(tx, { ...current, status: current.status }, { userId, label: actorLabel(user) });
    if (!summary) return { version: input.expectedVersion };
    const updated = await tx.decision.updateMany({
      where: { id: current.id, workspaceId: input.workspaceId, deletedAt: null, version: input.expectedVersion },
      data: { version: { increment: 1 } },
    });
    if (updated.count !== 1) throw new AppError("CONFLICT", "Someone changed this decision. Reload to see their changes.");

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
    return { version: input.expectedVersion + 1 };
  });
}

export const decisionDetailsService = {
  // The full list in order (FR-21): kept ids are updated, new ones added,
  // the rest removed. A state change stamps checkedAt. A reason linked to a
  // public premise takes its state from there (Public Premises FR-30).
  async setAssumptions(userId: string, input: SetAssumptionsInput) {
    const entries = await entriesForSave();
    return changeDetails(userId, input, "assumptions", async (tx, decision, actor) => {
      const place = { workspaceId: input.workspaceId, decisionId: decision.id };
      const { unlinked } = await saveReasons(tx, place, input.assumptions.map((item) => ({ ...item, note: item.note ?? null })), { decided: decision.status === "DECIDED" });
      await syncNotices(tx, place, { actor, entries, answers: givenAnswers(input.premiseAnswers), unlinked });
      const saved = await tx.decisionAssumption.findMany({ where: { decisionId: decision.id }, select: { state: true } });
      return { count: saved.length, failed: saved.filter((item) => item.state === "FAILED").length };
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
