import { guestGrantInputSchema, type GuestGrantInput } from "@repo/validators/enterprise";

import type { Prisma } from "../../app/generated/prisma/client";
import { GUESTS_PER_WORKSPACE } from "../../lib/enterprise/limits";
import { AppError } from "../errors/app-error";
import { activityActorLabel, memberLabel, recordActivity } from "../services/activity.service";
import { applyGrant, emitGuestChanged, resolveGrantTarget } from "./guest-grants";

// Joining with a guest invite (H7 TDD, Guests; FRD FR-21). invite.service's
// join calls this for an invite with role GUEST, inside its transaction, for
// someone who is not in the workspace: a full member or a guest who opens the
// link keeps what they have (join returns before this). The invite promised
// some items and an end date; anything since deleted, archived or made
// private to others is left out, and nothing left means the link no longer
// works.

type Db = Prisma.TransactionClient;

export type GuestInviteRow = {
  id: string;
  workspaceId: string;
  createdById: string | null;
  guestGrants: Prisma.JsonValue | null;
  guestExpiresAt: Date | null;
};

export const GUEST_INVITE_ENDED = "This invite link no longer works. Ask the person who shared it for a new one.";
export const GUEST_LIMIT = `A workspace can have up to ${GUESTS_PER_WORKSPACE} guests.`;

export function readInviteGrants(value: Prisma.JsonValue | null): GuestGrantInput[] {
  const parsed = guestGrantInputSchema.array().safeParse(value ?? []);
  return parsed.success ? parsed.data : [];
}

// Guests are counted one join at a time per workspace, so the limit holds.
export async function assertGuestRoom(db: Db, workspaceId: string) {
  await db.$queryRaw`SELECT "id" FROM "Workspace" WHERE "id" = ${workspaceId} FOR NO KEY UPDATE`;
  // membership: guest-aware
  const guests = await db.workspaceMember.count({ where: { workspaceId, role: "GUEST" } });
  if (guests >= GUESTS_PER_WORKSPACE) throw new AppError("BAD_REQUEST", GUEST_LIMIT);
}

export async function applyGuestInvite(db: Db, invite: GuestInviteRow, userId: string, now = new Date()): Promise<{ joined: boolean }> {
  if (invite.guestExpiresAt && invite.guestExpiresAt <= now) throw new AppError("NOT_FOUND", GUEST_INVITE_ENDED);
  const items = [];
  for (const grant of readInviteGrants(invite.guestGrants)) {
    const target = await resolveGrantTarget(db, invite.workspaceId, invite.createdById, grant);
    if (target) items.push({ grant, target });
  }
  if (!items.length) throw new AppError("NOT_FOUND", GUEST_INVITE_ENDED);
  await assertGuestRoom(db, invite.workspaceId);

  // membership: guest-aware (a write)
  await db.workspaceMember.create({
    data: { workspaceId: invite.workspaceId, userId, role: "GUEST", guestExpiresAt: invite.guestExpiresAt, guestInvitedById: invite.createdById },
  });
  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, username: true } });
  const actor = { userId, label: activityActorLabel(user) };
  for (const { grant, target } of items) {
    await applyGrant(db, { workspaceId: invite.workspaceId, guestId: userId, grant, target, grantedById: invite.createdById, line: { actor, action: "joined" } });
  }
  const label = await memberLabel(db, userId);
  await recordActivity(db, {
    workspaceId: invite.workspaceId, actorUserId: userId, actorLabel: label,
    kind: "MEMBER_ADDED", subjectType: "MEMBER", subjectId: userId,
    summary: { member: label, role: "GUEST", via: "invite" },
  });
  emitGuestChanged(invite.workspaceId, userId, userId);
  return { joined: true };
}
