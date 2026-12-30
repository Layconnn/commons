import { GENERAL_CHANNEL_NAME } from "@repo/validators/conversation";
import { Prisma } from "../../app/generated/prisma/client";

import { emitLive } from "../live/publish";

// Conversations follow workspace membership (real time TDD, "Shared server
// modules"; FRD FR-8, FR-67). Called inside the transaction that changes the
// membership, beside withdrawReviewsForMember.

type Tx = Prisma.TransactionClient;

export const GENERAL_CREATED_BY = "Commons";

// Every workspace has one public #general (FR-8). Called from
// workspaceService.create after the owner's membership exists; the owner joins it.
export async function ensureGeneralChannel(tx: Tx, workspaceId: string, ownerId: string): Promise<string> {
  const existing = await tx.conversation.findFirst({ where: { workspaceId, isGeneral: true }, select: { id: true } });
  const general = existing ?? await tx.conversation.create({
    data: { workspaceId, kind: "PUBLIC_CHANNEL", name: GENERAL_CHANNEL_NAME, isGeneral: true, createdByLabel: GENERAL_CREATED_BY },
    select: { id: true },
  });
  await joinDefaultChannels(tx, workspaceId, ownerId);
  return general.id;
}

// Members added later join #general (FR-8), read up to now so they start with
// no unread messages. Called where members are added: addMember and invite
// acceptance. Safe to call twice.
export async function joinDefaultChannels(tx: Tx, workspaceId: string, userId: string): Promise<void> {
  const general = await tx.conversation.findFirst({ where: { workspaceId, isGeneral: true }, select: { id: true } });
  if (!general) return;
  const { count } = await tx.conversationMember.createMany({
    data: [{ conversationId: general.id, workspaceId, userId, lastReadAt: new Date() }],
    skipDuplicates: true,
  });
  if (!count) return;
  await tx.conversation.update({ where: { id: general.id }, data: { memberCount: { increment: count } } });
  emitLive({ k: "conversation.changed", w: workspaceId, t: general.id, by: userId });
}

// After a member leaves or is removed (FR-67). Their conversation memberships
// have already gone with the workspace membership (a cascade); this keeps
// participant counts true, archives private channels left empty (FR-5), fails
// their pending scheduled messages in that workspace (FR-44, reason REMOVED)
// and deletes their reminders there.
export async function afterMemberLeft(tx: Tx, workspaceId: string, userId: string): Promise<void> {
  const scheduled = await tx.scheduledMessage.updateMany({
    where: { workspaceId, authorId: userId, status: "PENDING" },
    data: { status: "FAILED", failureReason: "REMOVED" },
  });
  const reminders = await tx.reminder.deleteMany({ where: { workspaceId, userId } });
  await tx.$executeRaw`
    UPDATE "Conversation" c
    SET "memberCount" = counts.n, "updatedAt" = CURRENT_TIMESTAMP
    FROM (
      SELECT c2."id", count(cm."userId")::int AS n
      FROM "Conversation" c2
      LEFT JOIN "ConversationMember" cm ON cm."conversationId" = c2."id"
      WHERE c2."workspaceId" = ${workspaceId}
      GROUP BY c2."id"
    ) counts
    WHERE c."id" = counts."id" AND c."memberCount" <> counts.n
  `;
  await tx.conversation.updateMany({
    where: { workspaceId, kind: "PRIVATE_CHANNEL", archivedAt: null, memberCount: 0 },
    data: { archivedAt: new Date() },
  });
  if (scheduled.count) emitLive({ k: "schedule.changed", u: userId });
  if (reminders.count) emitLive({ k: "reminder.changed", u: userId });
}
