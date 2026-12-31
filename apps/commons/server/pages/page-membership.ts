import type { Prisma } from "../../app/generated/prisma/client";
import { emitPage } from "./page-live";

// Pages when a member leaves a workspace or is removed (knowledge FRD, FR-63,
// FR-73). Page editor rows go by cascade with the membership. Pages they
// owned lose their owner and their verification, so managers see "Needs an
// owner"; their private pages stay theirs and become readable again if they
// rejoin (readablePageFilter requires membership). Action items keep their
// assignee and show "Former owner" until reassigned. Called inside the
// leave, remove and erasure transactions, beside afterMemberLeft.
export async function pagesAfterMemberLeft(tx: Prisma.TransactionClient, workspaceId: string, userId: string): Promise<void> {
  const owned = await tx.page.findMany({
    where: { workspaceId, ownerId: userId, access: { not: "PRIVATE" } },
    select: { id: true, workspaceId: true, access: true, createdById: true },
  });
  if (!owned.length) return;
  await tx.page.updateMany({
    where: { id: { in: owned.map((page) => page.id) } },
    data: {
      ownerId: null,
      verifiedAt: null,
      verifiedById: null,
      verifiedByLabel: null,
      verifiedUntil: null,
      verificationNotifiedFor: null,
      editorsSinceVerified: [],
    },
  });
  for (const page of owned) emitPage(page, "page.changed");
}
