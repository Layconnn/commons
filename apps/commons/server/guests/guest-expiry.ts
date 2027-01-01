import { GUEST_EXPIRY_REMINDER_DAYS } from "../../lib/enterprise/limits";
import { prisma } from "../db/prisma";
import { recordAudit } from "../enterprise/audit";
import { fullMemberIds, fullMemberWhere } from "../enterprise/membership";
import type { EnterpriseSweepStep } from "../enterprise/sweep-types";
import { AppError } from "../errors/app-error";
import { withLiveChanges } from "../live/publish";
import { captureError } from "../observability/sentry";
import { activityActorLabel } from "../services/activity.service";
import { notificationService } from "../services/notification.service";
import { afterMemberRemoved, removeMemberCore } from "../services/workspace.service";
import { emitGuestChanged } from "./guest-grants";

// Guest expiry (H7 TDD; FRD FR-6, FR-25). Three days ahead, whoever invited
// the guest hears once (a manager, if the inviter is no longer a member); at
// the date the guest is removed, by Commons. Their access already stopped at
// the date itself (guest-access.ts), so a late sweep gives nobody more time.
// Every part is safe to repeat.

const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH = 50;

async function remind(guest: { workspaceId: string; userId: string; guestExpiresAt: Date; guestInvitedById: string | null; user: { name: string | null; username: string } }, now: Date) {
  // Claimed first, so two sweeps at once send one notice.
  // membership: guest-aware
  const claimed = await prisma.workspaceMember.updateMany({
    where: { workspaceId: guest.workspaceId, userId: guest.userId, role: "GUEST", guestExpiresAt: guest.guestExpiresAt, guestExpiryNotifiedAt: null },
    data: { guestExpiryNotifiedAt: now },
  });
  if (!claimed.count) return false;
  const inviter = guest.guestInvitedById ? await fullMemberIds(prisma, guest.workspaceId, [guest.guestInvitedById]) : [];
  const recipients = inviter.length ? inviter : (await prisma.workspaceMember.findMany({
    where: { ...fullMemberWhere(guest.workspaceId), role: { in: ["OWNER", "ADMIN"] } }, select: { userId: true },
  })).map((row) => row.userId);
  const days = Math.max(1, Math.ceil((guest.guestExpiresAt.getTime() - now.getTime()) / DAY_MS));
  await notificationService.enqueueEnterpriseNotice({
    actorUserId: null, workspaceId: guest.workspaceId, type: "GUEST_EXPIRING", recipientUserIds: recipients,
    message: `Guest access for ${activityActorLabel(guest.user)} ends in ${days} ${days === 1 ? "day" : "days"}.`,
    dedupeKey: `${guest.userId}:${guest.guestExpiresAt.toISOString().slice(0, 10)}`,
    metadata: { guestUserId: guest.userId },
  }).catch(async (error: unknown) => {
    // Not sent: the next sweep tries again.
    // membership: guest-aware
    await prisma.workspaceMember.updateMany({ where: { workspaceId: guest.workspaceId, userId: guest.userId, role: "GUEST", guestExpiryNotifiedAt: now }, data: { guestExpiryNotifiedAt: null } });
    throw error;
  });
  return true;
}

async function expire(guest: { workspaceId: string; userId: string; guestExpiresAt: Date }, now: Date) {
  return withLiveChanges(async () => {
    const removed = await prisma.$transaction(async (tx) => {
      // Still a guest whose date has passed: an extension or a promotion since wins.
      const rows = await tx.$queryRaw<{ userId: string }[]>`
        SELECT "userId" FROM "WorkspaceMember" -- membership: guest-aware
        WHERE "workspaceId" = ${guest.workspaceId} AND "userId" = ${guest.userId} AND "role" = 'GUEST' AND "guestExpiresAt" <= ${now}::timestamp
        FOR UPDATE`;
      if (!rows.length) return false;
      const { label } = await removeMemberCore(tx, guest.workspaceId, guest.userId, { userId: null, label: "Commons" }, { previousRole: "GUEST", reason: "Access ended" });
      await recordAudit(tx, {
        workspaceId: guest.workspaceId, actor: "system", action: "GUEST_REMOVED",
        target: { type: "guest", id: guest.userId, label }, details: { reason: "Access ended", expiresAt: guest.guestExpiresAt.toISOString() },
      });
      return true;
    }).catch((error: unknown) => {
      // They left, or someone removed them, between the two.
      if (error instanceof AppError && error.code === "NOT_FOUND") return false;
      throw error;
    });
    if (!removed) return false;
    await afterMemberRemoved(guest.workspaceId, guest.userId);
    emitGuestChanged(guest.workspaceId, guest.userId, null);
    return true;
  });
}

export const guestExpirySweep: EnterpriseSweepStep = async (now, deadline) => {
  let count = 0;
  let failed = false;
  const due = async (where: { guestExpiresAt: { lte: Date } | { gt: Date; lte: Date }; guestExpiryNotifiedAt?: null }) => prisma.workspaceMember.findMany({
    // membership: guest-aware
    where: { role: "GUEST", ...where },
    orderBy: [{ guestExpiresAt: "asc" }, { id: "asc" }],
    take: BATCH,
    select: { workspaceId: true, userId: true, guestExpiresAt: true, guestInvitedById: true, user: { select: { name: true, username: true } } },
  });
  const run = async (rows: Awaited<ReturnType<typeof due>>, step: (guest: (typeof rows)[number] & { guestExpiresAt: Date }, now: Date) => Promise<boolean>) => {
    for (const row of rows) {
      if (Date.now() >= deadline) return false;
      if (!row.guestExpiresAt) continue;
      try {
        if (await step({ ...row, guestExpiresAt: row.guestExpiresAt }, now)) count += 1;
      } catch (error) {
        // One guest that fails does not hold up the others; the next sweep tries again.
        failed = true;
        captureError(error, { area: "guest-expiry", workspaceId: row.workspaceId });
      }
    }
    return true;
  };
  const ended = await due({ guestExpiresAt: { lte: now } });
  if (!await run(ended, expire)) return { count, done: false };
  const soon = await due({ guestExpiresAt: { gt: now, lte: new Date(now.getTime() + GUEST_EXPIRY_REMINDER_DAYS * DAY_MS) }, guestExpiryNotifiedAt: null });
  if (!await run(soon, remind)) return { count, done: false };
  return { count, done: failed || (ended.length < BATCH && soon.length < BATCH) };
};
