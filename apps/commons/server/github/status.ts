import type { GitHubStatus } from "@repo/validators/github";

import { prisma } from "../db/prisma";
import { isManager, requireWorkMember } from "../work/work.access";
import { githubConfigured } from "./config";

// github.status (work FRD, FR-47; complete in row 1): whether the server has
// the GitHub App, and the workspace's connections. Any member may read it;
// the settings page and the GitHub sections decide what to offer from it.
export async function githubStatus(userId: string, workspaceId: string): Promise<GitHubStatus> {
  const role = await requireWorkMember(prisma, userId, workspaceId);
  const connections = await prisma.gitHubConnection.findMany({
    where: { workspaceId },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      installation: {
        select: { accountLogin: true, accountType: true, suspendedAt: true, _count: { select: { repositories: { where: { removedAt: null } } } } },
      },
    },
  });
  return {
    configured: githubConfigured(),
    connections: connections.map((connection) => ({
      id: connection.id,
      accountLogin: connection.installation.accountLogin,
      accountType: connection.installation.accountType,
      suspended: Boolean(connection.installation.suspendedAt),
      repositoryCount: connection.installation._count.repositories,
    })),
    canManage: isManager(role),
  };
}
