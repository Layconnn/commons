import type { Prisma } from "../../app/generated/prisma/client";
import { AppError } from "../errors/app-error";

// Joining with a guest invite (H7 TDD, Guests; FRD FR-21). invite.service's
// join calls this for an invite with role GUEST, inside its transaction.
// Row 1 refuses guest invites (none can be created yet); row 4 replaces the
// body: create the GUEST membership with the grants and the end date, or,
// for someone already a full member, keep their role and drop the grants.

type Db = Prisma.TransactionClient;

export type GuestInviteRow = {
  id: string;
  workspaceId: string;
  createdById: string | null;
  guestGrants: Prisma.JsonValue | null;
  guestExpiresAt: Date | null;
};

export const GUEST_INVITES_UNAVAILABLE = "Guest invites aren't available yet.";

export async function applyGuestInvite(db: Db, invite: GuestInviteRow, userId: string): Promise<{ joined: boolean }> {
  void db; void invite; void userId;
  throw new AppError("FORBIDDEN", GUEST_INVITES_UNAVAILABLE);
}
