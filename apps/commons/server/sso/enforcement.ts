import { Prisma, type SignInMethod } from "../../app/generated/prisma/client";
import { emailDomain } from "../../lib/enterprise/public-email-domains";
import { requiredMessage } from "../../lib/enterprise/sso-messages";
import { prisma, prismaTx } from "../db/prisma";
import { fullMemberWhere } from "../enterprise/membership";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { invalidateUserSessionsExcept } from "../middleware/auth";

// Require SSO (H7 TDD, Single sign-on; FRD FR-62). Password sign-in, Google
// and GitHub sign-in and "add a password" call assertSignInAllowed before a
// session starts.

type Db = Prisma.TransactionClient;

// Thrown when a sign-in must go through the identity provider instead.
export class SsoRequiredError extends AppError {
  constructor(workspace: string, domain: string) {
    super("FORBIDDEN", requiredMessage(workspace, domain));
  }
}

// Refuses a person who is a full member, not the owner, of a workspace that
// requires SSO and has verified their email's domain.
export async function assertSignInAllowed(userId: string, method: SignInMethod): Promise<void> {
  if (method === "SSO") return;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  const domain = emailDomain(user?.email);
  if (!domain) return;
  const requiring = await prisma.workspaceDomain.findFirst({
    where: {
      domain,
      verifiedAt: { not: null },
      workspace: { ssoRequired: true, members: { some: { AND: [fullMemberWhere(undefined, userId), { role: { not: "OWNER" } }] } } },
    },
    select: { workspace: { select: { name: true } } },
  });
  if (requiring) throw new SsoRequiredError(requiring.workspace.name, domain);
}

// The full members, other than the owner, whose email is at a verified domain.
export async function affectedMemberIds(db: Db, workspaceId: string): Promise<string[]> {
  const rows = await db.$queryRaw<Array<{ userId: string }>>`
    SELECT m."userId" FROM "WorkspaceMember" m -- membership: full
    JOIN "User" u ON u."id" = m."userId"
    JOIN "WorkspaceDomain" d ON d."workspaceId" = m."workspaceId" AND d."verifiedAt" IS NOT NULL AND d."domain" = lower(substring(u."email" from '@([^@]+)$'))
    WHERE m."workspaceId" = ${workspaceId} AND m."role" IN ('ADMIN', 'MEMBER')`;
  return rows.map((row) => row.userId);
}

export async function affectedMemberCount(workspaceId: string): Promise<number> {
  return (await affectedMemberIds(prismaTx, workspaceId)).length;
}

const SESSION_BATCH = 20;

// Ends every session of the affected members that this workspace's SSO did
// not start. Their open tabs find out through session.changed.
export async function endSessionsWithoutSso(workspaceId: string, by: string): Promise<number> {
  const userIds = await affectedMemberIds(prismaTx, workspaceId);
  for (let index = 0; index < userIds.length; index += SESSION_BATCH) {
    await Promise.all(userIds.slice(index, index + SESSION_BATCH).map(async (userId) => {
      const kept = await prisma.userSession.findMany({ where: { userId, endedAt: null, signInMethod: "SSO", ssoWorkspaceId: workspaceId }, select: { id: true } });
      const keep = kept.map((session) => session.id);
      await invalidateUserSessionsExcept(userId, new Set(keep));
      await prisma.userSession.updateMany({ where: { userId, endedAt: null, id: { notIn: keep } }, data: { endedAt: new Date() } });
      emitLive({ k: "session.changed", u: userId, by });
    }));
  }
  return userIds.length;
}
