import { Prisma, type WorkspaceRole } from "../../app/generated/prisma/client";
import { heldWorkspaces, isHeld, notHeldSql, notHeldWhere } from "../two-step/context";

// Workspace membership, full or guest-aware (H7 TDD, Foundation; FRD FR-2,
// NFR-2). A guest holds a WorkspaceMember row with role GUEST so their
// content stays attributable and their conversation memberships keep their
// foreign keys, but every check that is not explicitly guest-aware must
// treat them exactly like a non-member. Every read of WorkspaceMember in
// server/** goes through these helpers, or carries a
// "// membership: full" / "// membership: guest-aware" comment;
// server/enterprise/membership.scan.test.mjs fails the build otherwise.
//
// getMembershipRole (workspace.access.ts) answers null for a guest, so every
// existing caller fails closed through one function.
//
// Required two-step (FR-82, FR-84) uses the same door: while the person
// asking is held back from a workspace, these helpers answer for them as for
// a non-member. Nobody else's membership changes (server/two-step/context.ts).

type Db = Prisma.TransactionClient;

// Owner, Admin or Member: the roles the permission matrix and capabilities know.
export type FullRole = Exclude<WorkspaceRole, "GUEST">;

// For guest-aware code only.
export type AccessRole = { role: WorkspaceRole; guest: boolean };

export function isFullRole(role: WorkspaceRole | null | undefined): role is FullRole {
  return role === "OWNER" || role === "ADMIN" || role === "MEMBER";
}

// A full membership, for Prisma queries on WorkspaceMember. Both keys are
// optional so it composes: fullMemberWhere(workspaceId) lists full members,
// fullMemberWhere(undefined, userId) a person's full memberships.
export function fullMemberWhere(workspaceId?: string, userId?: string): Prisma.WorkspaceMemberWhereInput {
  return {
    ...(workspaceId !== undefined ? { workspaceId } : {}),
    ...(userId !== undefined ? { userId } : {}),
    role: { not: "GUEST" },
    ...(userId !== undefined ? notHeldWhere(userId) : {}),
  };
}

// Every membership of the person asking, a guest's included, in the
// workspaces they may open now. For guest-aware code only.
export function accessMemberWhere(userId: string): Prisma.WorkspaceMemberWhereInput {
  return { userId, ...notHeldWhere(userId) };
}

// A workspace relation filter: the workspace has this person as a full member
// (`workspace: { members: hasFullMember(userId) }`).
export function hasFullMember(userId: string): Prisma.WorkspaceMemberListRelationFilter {
  return { some: fullMemberWhere(undefined, userId) };
}

// A user relation filter: the person is a full member of this workspace
// (`user: { memberships: isFullMemberOf(workspaceId) }`).
export function isFullMemberOf(workspaceId: string): Prisma.WorkspaceMemberListRelationFilter {
  return { some: fullMemberWhere(workspaceId) };
}

// The SQL condition for raw reads: the person is a full member of the
// workspace in workspaceColumn (a column reference such as d."workspaceId",
// given as SQL, or a workspace id given as a string parameter with
// Prisma.sql`${workspaceId}`).
export function fullMemberSql(userId: string, workspaceColumn: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`EXISTS (SELECT 1 FROM "WorkspaceMember" wm WHERE wm."workspaceId" = ${workspaceColumn} AND wm."userId" = ${userId} AND wm."role" <> 'GUEST'${heldWorkspaces(userId).size ? Prisma.sql` AND ${notHeldSql(userId, Prisma.sql`wm."workspaceId"`)}` : Prisma.empty})`;
}

// The caller's role including guests, for guest-aware code only.
export async function getAccessRole(db: Db, workspaceId: string, userId: string): Promise<AccessRole | null> {
  if (isHeld(workspaceId, userId)) return null;
  const row = await db.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
    select: { role: true },
  });
  return row ? { role: row.role, guest: row.role === "GUEST" } : null;
}

// The caller's full role in a transaction, or null for a guest or a non-member.
export async function fullMemberRole(db: Db, workspaceId: string, userId: string): Promise<FullRole | null> {
  const access = await getAccessRole(db, workspaceId, userId);
  return access && isFullRole(access.role) ? access.role : null;
}

// Of these people, the ones who are full members of the workspace (recipients, pickers, references).
export async function fullMemberIds(db: Db, workspaceId: string, userIds: readonly string[]): Promise<string[]> {
  const wanted = [...new Set(userIds)];
  if (!wanted.length) return [];
  const rows = await db.workspaceMember.findMany({ where: { ...fullMemberWhere(workspaceId), userId: { in: wanted } }, select: { userId: true } });
  return rows.map((row) => row.userId);
}
