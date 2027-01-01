import type {
  DissentHistoryInput,
  EditDissentInput,
  ListDissentInput,
  RecordDissentInput,
  WithdrawDissentInput,
} from "@repo/validators/dissent";
import type { ActivityKind } from "../../app/generated/prisma/client";

import { prisma, prismaTx } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { recordActivity } from "./activity.service";
import { actorLabel, lockDecision, requireMutationMember, type Tx } from "./decision-record";
import { notificationService } from "./notification.service";
import { canChangeDissent } from "./workspace.permissions";
import { hasFullMember } from "../enterprise/membership";
import { guestDecisionAccess } from "../guests/guest-access";

// Dissent notes (signature depth FRD, F4, FR-11, FR-12): after a decision is
// finalized, any member can put their disagreement on the record. One note
// per member per decision; its author edits it, keeping each earlier text as
// a revision (NFR-2), or withdraws it. A note is not part of what the
// decision says, so it never bumps the decision's version or asks reviewers
// again. Every change writes one activity event in the same transaction
// (FR-39), which is also the live notice for open records (FR-43).

const PROPOSAL_MESSAGE = "Use a review to disagree before it's finalized.";
const SECOND_NOTE_MESSAGE = "You've already recorded dissent here. Edit it instead.";
const NOT_FOUND_MESSAGE = "Dissent note not found.";

// What a reader sees of a note; a change also reads whether it was withdrawn.
const visibleSelect = {
  id: true,
  authorId: true,
  authorLabel: true,
  body: true,
  editCount: true,
  createdAt: true,
  updatedAt: true,
} as const;
const noteSelect = { ...visibleSelect, withdrawnAt: true } as const;

// The decision, for a reader who is a member of its workspace.
async function readableDecision(userId: string, input: { workspaceId: string; decisionId: string }) {
  // H7 slot (guest hook, row 4): a guest reads a decision shared with them (FR-20).
  const guest = await guestDecisionAccess(prismaTx, userId, input.decisionId);
  const decision = await prisma.decision.findFirst({
    where: { id: input.decisionId, workspaceId: input.workspaceId, deletedAt: null, ...(guest ? {} : { workspace: { members: hasFullMember(userId) } }) },
    select: { id: true, status: true },
  });
  if (!decision) throw new AppError("NOT_FOUND", "Decision not found.");
  return decision;
}

// Membership held through commit and the decision locked, so a note and a
// removal, finalizing or deleting are applied one at a time, and one member's
// two quick saves cannot both create a note.
async function lockedDecision(tx: Tx, userId: string, input: { workspaceId: string; decisionId: string }) {
  // H7 slot (guest hook, row 4): a guest records their own dissent on a decision shared with them (FR-20).
  if (!(await guestDecisionAccess(tx, userId, input.decisionId))) await requireMutationMember(tx, input.workspaceId, userId);
  await lockDecision(tx, input.workspaceId, input.decisionId);
  const decision = await tx.decision.findFirst({
    where: { id: input.decisionId, workspaceId: input.workspaceId, deletedAt: null },
    select: { id: true, question: true, status: true, ownerId: true, createdById: true },
  });
  if (!decision) throw new AppError("NOT_FOUND", "Decision not found.");
  return decision;
}

// The author's own visible note, for an edit or a withdrawal.
async function ownNote(tx: Tx, userId: string, input: { workspaceId: string; decisionId: string; dissentId: string }) {
  const note = await tx.decisionDissent.findFirst({
    where: { id: input.dissentId, decisionId: input.decisionId, workspaceId: input.workspaceId },
    select: noteSelect,
  });
  if (!note) throw new AppError("NOT_FOUND", NOT_FOUND_MESSAGE);
  if (!canChangeDissent(note, userId)) throw new AppError("FORBIDDEN", "Only the person who recorded this dissent can change it.");
  return note;
}

async function label(tx: Tx, userId: string) {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { name: true, username: true } });
  if (!user) throw new AppError("UNAUTHORIZED", "Authentication required.");
  return actorLabel(user);
}

function activity(tx: Tx, kind: ActivityKind, input: { workspaceId: string; userId: string; label: string; decision: { id: string; question: string }; dissentId: string }) {
  return recordActivity(tx, {
    workspaceId: input.workspaceId,
    actorUserId: input.userId,
    actorLabel: input.label,
    kind,
    subjectType: "DECISION",
    subjectId: input.decision.id,
    summary: { question: input.decision.question, dissentId: input.dissentId },
  });
}

export const dissentService = {
  // Visible notes, oldest first, and what the viewer may do. Withdrawn notes
  // are not shown (FR-12); proposals offer no dissent (they use reviews).
  async list(userId: string, input: ListDissentInput) {
    const decision = await readableDecision(userId, input);
    const rows = await prisma.decisionDissent.findMany({
      where: { decisionId: decision.id, workspaceId: input.workspaceId, withdrawnAt: null },
      select: visibleSelect,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const notes = rows.map((note) => ({
      ...note,
      edited: note.editCount > 0,
      mine: canChangeDissent(note, userId),
    }));
    const mine = notes.find((note) => note.mine) ?? null;
    const open = decision.status !== "PROPOSED";
    return {
      status: decision.status,
      notes,
      viewer: { canRecord: open && !mine, mineId: mine?.id ?? null },
    };
  },

  async record(userId: string, input: RecordDissentInput) {
    const recorded = await prisma.$transaction(async (tx) => {
      const decision = await lockedDecision(tx, userId, input);
      if (decision.status === "PROPOSED") throw new AppError("CONFLICT", PROPOSAL_MESSAGE);
      const authorLabel = await label(tx, userId);
      const existing = await tx.decisionDissent.findUnique({
        where: { decisionId_authorId: { decisionId: decision.id, authorId: userId } },
        select: { id: true, body: true, withdrawnAt: true },
      });
      if (existing && !existing.withdrawnAt) throw new AppError("CONFLICT", SECOND_NOTE_MESSAGE);

      let dissentId: string;
      if (existing?.withdrawnAt) {
        // Recording again after a withdrawal starts a new note in the same
        // row (one per member). The withdrawn text is kept as a revision
        // dated at its withdrawal, before the new note began, so the new
        // note's history does not show it.
        await tx.decisionDissentRevision.create({ data: { dissentId: existing.id, body: existing.body, createdAt: existing.withdrawnAt } });
        await tx.decisionDissent.update({
          where: { id: existing.id },
          data: { body: input.body, authorLabel, editCount: 0, withdrawnAt: null, createdAt: new Date() },
        });
        dissentId = existing.id;
      } else {
        const created = await tx.decisionDissent.create({
          data: { workspaceId: input.workspaceId, decisionId: decision.id, authorId: userId, authorLabel, body: input.body },
          select: { id: true },
        });
        dissentId = created.id;
      }
      await activity(tx, "DECISION_DISSENT_RECORDED", { workspaceId: input.workspaceId, userId, label: authorLabel, decision, dissentId });
      return { decision, authorLabel };
    });
    // After commit, best effort: the note stands even if the notice fails.
    // The owner hears about it (FR-11, FR-40); a decision without an owner
    // tells its creator. Never the person who wrote it.
    const recipient = recorded.decision.ownerId ?? recorded.decision.createdById;
    if (recipient && recipient !== userId) {
      await notificationService.enqueueDecisionReview({
        actorUserId: userId, workspaceId: input.workspaceId, decisionId: recorded.decision.id, question: recorded.decision.question,
        type: "DISSENT_ADDED", recipientUserIds: [recipient],
        message: `${recorded.authorLabel} recorded dissent on “${recorded.decision.question}”.`,
      });
    }
    return this.list(userId, input);
  },

  // The earlier text is kept and viewable (FR-12, NFR-2). Saving the same
  // text again changes nothing and records nothing.
  async edit(userId: string, input: EditDissentInput) {
    await prisma.$transaction(async (tx) => {
      const decision = await lockedDecision(tx, userId, input);
      const note = await ownNote(tx, userId, input);
      if (note.withdrawnAt) throw new AppError("NOT_FOUND", NOT_FOUND_MESSAGE);
      if (note.body === input.body) return;
      await tx.decisionDissentRevision.create({ data: { dissentId: note.id, body: note.body } });
      await tx.decisionDissent.update({ where: { id: note.id }, data: { body: input.body, editCount: { increment: 1 } } });
      await activity(tx, "DECISION_DISSENT_EDITED", { workspaceId: input.workspaceId, userId, label: await label(tx, userId), decision, dissentId: note.id });
    });
    return this.list(userId, input);
  },

  // Withdrawn notes no longer show; the withdrawal stays in the activity feed
  // (FR-12). Withdrawing twice records it once.
  async withdraw(userId: string, input: WithdrawDissentInput) {
    await prisma.$transaction(async (tx) => {
      const decision = await lockedDecision(tx, userId, input);
      const note = await ownNote(tx, userId, input);
      if (note.withdrawnAt) return;
      await tx.decisionDissent.update({ where: { id: note.id }, data: { withdrawnAt: new Date() } });
      await activity(tx, "DECISION_DISSENT_WITHDRAWN", { workspaceId: input.workspaceId, userId, label: await label(tx, userId), decision, dissentId: note.id });
    });
    return this.list(userId, input);
  },

  // A visible note's earlier versions, newest first: each is the text an edit
  // replaced, dated when it was replaced.
  async history(userId: string, input: DissentHistoryInput) {
    const decision = await readableDecision(userId, input);
    const note = await prisma.decisionDissent.findFirst({
      where: { id: input.dissentId, decisionId: decision.id, workspaceId: input.workspaceId, withdrawnAt: null },
      select: { id: true, body: true, createdAt: true, updatedAt: true, authorLabel: true },
    });
    if (!note) throw new AppError("NOT_FOUND", NOT_FOUND_MESSAGE);
    const earlier = await prisma.decisionDissentRevision.findMany({
      where: { dissentId: note.id, createdAt: { gte: note.createdAt } },
      select: { id: true, body: true, createdAt: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    return { dissentId: note.id, authorLabel: note.authorLabel, current: { body: note.body, updatedAt: note.updatedAt }, earlier };
  },
};
