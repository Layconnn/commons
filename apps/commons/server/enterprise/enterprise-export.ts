import { prisma } from "../db/prisma";
import { tokenPrefix } from "./tokens";

// Enterprise in an account export (H7 FRD, FR-79; TDD, row 12): the person's
// teams, the guest access they were given, their personal API tokens, the
// single sign-on and SCIM identities that lead to this account, whether a
// workspace manages it, the imports they ran and the admin actions they took.
//
// Never a secret: a token is exported as its public prefix and last four
// characters, never its hash. Admin events about them by others belong to
// the workspace's audit log, not to this file.

export async function exportEnterprise(userId: string) {
  const workspace = { select: { id: true, name: true } } as const;
  const [user, teams, guestOf, grants, tokens, sso, scim, imports, actions] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { managedByWorkspace: workspace } }),
    prisma.teamMember.findMany({
      where: { userId },
      select: { workspaceId: true, isLead: true, createdAt: true, team: { select: { name: true, handle: true, archivedAt: true } } },
      orderBy: { createdAt: "asc" },
    }),
    // membership: guest-aware (the person's own guest memberships)
    prisma.workspaceMember.findMany({ where: { userId, role: "GUEST" }, select: { workspaceId: true, guestExpiresAt: true } }),
    prisma.guestGrant.findMany({
      where: { userId },
      select: {
        kind: true, access: true, createdAt: true, grantedById: true, workspace,
        conversation: { select: { name: true } },
        page: { select: { title: true, access: true, createdById: true } },
        decision: { select: { question: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.apiToken.findMany({
      where: { kind: "PERSONAL", userId },
      select: {
        id: true, kind: true, name: true, lastFour: true, scopes: true, allWorkspaces: true, workspaceIds: true,
        createdAt: true, lastUsedAt: true, expiresAt: true, revokedAt: true,
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.ssoIdentity.findMany({ where: { userId }, select: { issuer: true, email: true, createdAt: true, lastSignInAt: true, workspace }, orderBy: { createdAt: "asc" } }),
    prisma.scimIdentity.findMany({
      where: { userId },
      select: { userName: true, givenName: true, familyName: true, displayName: true, externalId: true, active: true, createdAt: true, updatedAt: true, workspace },
      orderBy: { createdAt: "asc" },
    }),
    prisma.importJob.findMany({
      where: { createdById: userId },
      select: { workspaceId: true, kind: true, name: true, status: true, created: true, createdAt: true, completedAt: true, undoneAt: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.auditEvent.findMany({
      where: { actorUserId: userId },
      select: { workspaceId: true, action: true, targetType: true, targetLabel: true, createdAt: true },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  const endsAt = new Map(guestOf.map((row) => [row.workspaceId, row.guestExpiresAt]));

  return {
    teams: teams.map((row) => ({ workspaceId: row.workspaceId, team: row.team.name, handle: row.team.handle, lead: row.isLead, archived: Boolean(row.team.archivedAt), joinedAt: row.createdAt })),
    guestAccess: grants.map(({ workspace: where, page, ...row }) => ({
      workspaceId: where.id,
      workspace: where.name,
      kind: row.kind,
      // A page made private since is closed to them, its title included
      // (guestPageGrants in server/guests/guest-access.ts).
      title: page ? (page.access !== "PRIVATE" || (row.grantedById !== null && row.grantedById === page.createdById) ? page.title : null) : row.conversation?.name ?? row.decision?.question ?? null,
      access: row.access,
      sharedAt: row.createdAt,
      endsAt: endsAt.get(where.id) ?? null,
    })),
    apiTokens: tokens.map((row) => ({
      name: row.name, prefix: tokenPrefix(row.kind, row.id), lastFour: row.lastFour, scopes: row.scopes,
      workspaces: row.allWorkspaces ? ("all" as const) : row.workspaceIds,
      createdAt: row.createdAt, lastUsedAt: row.lastUsedAt, expiresAt: row.expiresAt, revokedAt: row.revokedAt,
    })),
    singleSignOn: sso.map((row) => ({ workspaceId: row.workspace.id, workspace: row.workspace.name, issuer: row.issuer, email: row.email, linkedAt: row.createdAt, lastSignInAt: row.lastSignInAt })),
    provisionedBy: scim.map(({ workspace: where, ...row }) => ({ workspaceId: where.id, workspace: where.name, ...row })),
    managedBy: user.managedByWorkspace ? { workspaceId: user.managedByWorkspace.id, workspace: user.managedByWorkspace.name } : null,
    imports: imports.map(({ kind, name, createdAt, ...row }) => ({ ...row, source: kind, file: name, startedAt: createdAt })),
    adminActions: actions.map((row) => ({ workspaceId: row.workspaceId, action: row.action, itemType: row.targetType, item: row.targetLabel, at: row.createdAt })),
  };
}
