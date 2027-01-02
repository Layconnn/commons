import type { Prisma } from "../../app/generated/prisma/client";

import { DEFAULT_LOWEST, roleHolds } from "../../lib/enterprise/capabilities";
import { fullMemberWhere, isFullRole } from "../enterprise/membership";

// Everyone who manages integrations in a workspace (H7 FRD, FR-48): by role,
// or through a grant (this capability is granted to people, never to teams).
export async function integrationManagerIds(db: Prisma.TransactionClient, workspaceId: string): Promise<string[]> {
  const [policy, grants, members] = await Promise.all([
    db.capabilityPolicy.findFirst({ where: { workspaceId, capability: "MANAGE_INTEGRATIONS" }, select: { lowestRole: true } }),
    db.capabilityGrant.findMany({
      where: { workspaceId, capability: "MANAGE_INTEGRATIONS", userId: { not: null } },
      select: { userId: true },
    }),
    db.workspaceMember.findMany({ where: fullMemberWhere(workspaceId), select: { userId: true, role: true } }),
  ]);
  const lowest = policy?.lowestRole ?? DEFAULT_LOWEST.MANAGE_INTEGRATIONS;
  const granted = new Set(grants.map((grant) => grant.userId));
  return members.filter((member) => granted.has(member.userId) || (isFullRole(member.role) && roleHolds(member.role, lowest))).map((member) => member.userId);
}
