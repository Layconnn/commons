import type { Prisma } from "../../app/generated/prisma/client";

import { deleteUserCache } from "../ai/cache";

type Tx = Prisma.TransactionClient;

// Intelligence at account erasure (H6 FRD, FR-50; TDD, row 8). Inside the
// erasure transaction, after the memberships (and with them the visit times
// lastActiveAt and catchUpFrom) and the preferences (aiFeatures, aiDigest)
// have gone:
// - every cached output made for them goes, in every workspace, including
//   any left behind in a workspace they had already left;
// - usage rows and ratings stay as counts without the member, so workspace
//   usage and the helpful share do not change;
// - decisions they proposed keep aiAssisted (it describes the record, not
//   the person), and shared outputs (digest briefs, decision checks) stay.
export async function eraseIntelligenceForMember(tx: Tx, userId: string): Promise<void> {
  await deleteUserCache(tx, userId);
  await tx.aiUsage.updateMany({ where: { userId }, data: { userId: null } });
  await tx.aiFeedback.updateMany({ where: { userId }, data: { userId: null } });
}
